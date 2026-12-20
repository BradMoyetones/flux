package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
)

var errNotConnected = errors.New("la cuenta no está conectada a WhatsApp")

type manager struct {
	dir          string
	out          *output
	versionReady <-chan struct{}
	mu           sync.Mutex
	accounts     map[string]*account
}

// account is one linked phone. mu serialises start, stop and remove.
type account struct {
	id  string
	m   *manager
	mu  sync.Mutex
	db  *sqlstore.Container
	cli atomic.Pointer[whatsmeow.Client]
	// live is true while whatsmeow is connected, pairing or reconnecting by itself.
	live atomic.Bool

	sendMu   sync.Mutex
	lastSend time.Time
}

// validID keeps the account name usable as a file name on every system and inside a SQLite URI.
func validID(id string) bool {
	return id != "" && len(id) <= 64 && !strings.HasPrefix(id, ".") && id == strings.TrimSpace(id) &&
		!strings.ContainsFunc(id, func(r rune) bool { return r < ' ' || strings.ContainsRune(`/\:*?"<>|#%`, r) })
}

func (m *manager) account(id string) (*account, error) {
	if !validID(id) {
		return nil, fmt.Errorf("el nombre de cuenta %q no es válido", id)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	acc := m.accounts[id]
	if acc == nil {
		acc = &account{id: id, m: m}
		m.accounts[id] = acc
	}
	return acc, nil
}

func (m *manager) closeAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, acc := range m.accounts {
		if cli := acc.cli.Load(); cli != nil {
			cli.Disconnect()
		}
	}
}

func (a *account) emit(state, reason string) {
	a.m.out.write(stateEvent{Event: "state", Account: a.id, State: state, Reason: reason})
}

func (a *account) dbPath() string {
	return filepath.Join(a.m.dir, a.id+".db")
}

// open prepares a new client. whatsmeow clients cannot be reused after a logout.
func (a *account) open() (*whatsmeow.Client, error) {
	if a.db == nil {
		dsn := fmt.Sprintf("file:%s?_foreign_keys=on&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)", a.dbPath())
		db, err := sqlstore.New(context.Background(), "sqlite", dsn, waLog.Stdout("DB "+a.id, "WARN", false))
		if err != nil {
			return nil, fmt.Errorf("no se pudo abrir la base de datos de la cuenta: %w", err)
		}
		a.db = db
	}
	device, err := a.db.GetFirstDevice(context.Background())
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer la cuenta: %w", err)
	}
	if old := a.cli.Load(); old != nil {
		old.Disconnect()
	}
	cli := whatsmeow.NewClient(device, waLog.Stdout(a.id, "WARN", false))
	cli.InitialAutoReconnect = true
	cli.AddEventHandler(func(evt any) { a.onEvent(cli, evt) })
	a.cli.Store(cli)
	return cli, nil
}

// start connects the account; it does nothing if it is already live. With pair it also
// asks for a QR code when there is no linked phone, which only makes sense with a user watching.
func (a *account) start(pair bool) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.live.Load() {
		return nil
	}
	<-a.m.versionReady

	cli, err := a.open()
	if err != nil {
		a.emit("error", err.Error())
		return err
	}
	if cli.Store.ID == nil {
		if !pair {
			return errors.New("la cuenta no está vinculada a un teléfono")
		}
		codes, err := cli.GetQRChannel(context.Background())
		if err != nil {
			return err
		}
		go a.watchPairing(cli, codes)
	}

	a.live.Store(true)
	a.emit("starting", "")
	// With a linked phone, being offline is not an error: whatsmeow keeps retrying.
	if err := cli.Connect(); err != nil {
		err = fmt.Errorf("no se pudo conectar con WhatsApp: %w", err)
		a.end("error", err.Error())
		return err
	}
	return nil
}

func (a *account) watchPairing(cli *whatsmeow.Client, codes <-chan whatsmeow.QRChannelItem) {
	gotCode := false
	for item := range codes {
		if a.cli.Load() != cli {
			return
		}
		switch item.Event {
		case whatsmeow.QRChannelEventCode:
			gotCode = true
			a.m.out.write(stateEvent{Event: "state", Account: a.id, State: "awaiting_qr", QR: item.Code})
		case whatsmeow.QRChannelSuccess.Event:
			a.emit("starting", "")
		case whatsmeow.QRChannelTimeout.Event:
			if gotCode {
				a.end("stopped", "El código QR caducó sin escanearse.")
			} else {
				a.end("error", "WhatsApp cerró la conexión antes de enviar un código QR.")
			}
		case whatsmeow.QRChannelEventError:
			a.end("error", fmt.Sprintf("No se pudo vincular el teléfono: %v", item.Error))
		case whatsmeow.QRChannelEventPasskeyRequest, whatsmeow.QRChannelEventPasskeyResponse:
			a.end("error", "WhatsApp pide una clave de acceso para vincular esta cuenta, y Flux todavía no lo admite.")
		case whatsmeow.QRChannelScannedWithoutMultidevice.Event:
			a.emit("error", "El teléfono no tiene activados los dispositivos vinculados.")
		}
	}
}

// end reports a state that whatsmeow does not leave by itself.
func (a *account) end(state, reason string) {
	a.live.Store(false)
	a.emit(state, reason)
}

func (a *account) onEvent(cli *whatsmeow.Client, evt any) {
	if a.cli.Load() != cli {
		return
	}
	switch evt := evt.(type) {
	case *events.Message:
		a.onMessage(cli, evt)
	case *events.Connected, *events.KeepAliveRestored, *events.PushNameSetting:
		if cli.IsLoggedIn() && cli.Store.ID != nil {
			a.m.out.write(stateEvent{
				Event: "state", Account: a.id, State: "connected",
				Phone: "+" + cli.Store.ID.User, Name: cli.Store.PushName,
			})
		}
	case *events.Disconnected, *events.KeepAliveTimeout:
		// While pairing there is nothing to reconnect: the QR channel reports it.
		if cli.Store.ID != nil && a.live.Load() {
			a.emit("reconnecting", "Se perdió la conexión con WhatsApp.")
		}
	case *events.LoggedOut:
		reason := "La cuenta se desvinculó desde el teléfono."
		if evt.OnConnect && evt.Reason != events.ConnectFailureLoggedOut {
			reason = "WhatsApp cerró la sesión de esta cuenta. Revisa la aplicación en el teléfono."
		}
		a.end("logged_out", reason)
	case *events.StreamReplaced:
		a.end("replaced", "Otro programa abrió esta misma cuenta.")
	case *events.TemporaryBan:
		a.end("blocked", banReason(evt))
	case *events.ClientOutdated:
		a.end("error", "WhatsApp ya no acepta esta versión de Flux. Vuelve a conectar o actualiza la aplicación.")
	case *events.ConnectFailure:
		a.end("error", fmt.Sprintf("WhatsApp rechazó la conexión (%s %s).", evt.Reason.NumberString(), evt.Message))
	}
}

func banReason(ban *events.TemporaryBan) string {
	why := map[events.TempBanReason]string{
		events.TempBanSentToTooManyPeople:    "demasiados mensajes a personas que no te tienen en sus contactos",
		events.TempBanBlockedByUsers:         "demasiadas personas te bloquearon",
		events.TempBanCreatedTooManyGroups:   "demasiados grupos con personas que no te tienen en sus contactos",
		events.TempBanSentTooManySameMessage: "el mismo mensaje enviado a demasiadas personas",
		events.TempBanBroadcastList:          "demasiados mensajes a una lista de difusión",
	}[ban.Code]
	if why == "" {
		why = fmt.Sprintf("código %d", int(ban.Code))
	}
	reason := "WhatsApp bloqueó temporalmente la cuenta: " + why + "."
	if ban.Expire > 0 {
		reason += " Termina el " + time.Now().Add(ban.Expire).Format("02/01/2006 a las 15:04") + "."
	}
	return reason
}

func (a *account) stop() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if cli := a.cli.Load(); cli != nil {
		cli.Disconnect()
	}
	a.end("stopped", "")
	return nil
}

// remove unlinks the account from the phone and deletes its data. The data goes away even if
// WhatsApp cannot be reached; unlinked tells whether the phone knows about it.
func (a *account) remove() (any, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	cli := a.cli.Load()
	if _, err := os.Stat(a.dbPath()); err == nil && (cli == nil || !a.live.Load()) {
		if cli, err = a.open(); err != nil {
			return nil, err
		}
	}

	unlinked := true
	if cli != nil {
		if cli.Store.ID != nil {
			if !a.live.Load() {
				<-a.m.versionReady
				_ = cli.Connect()
			}
			unlinked = false
			if cli.WaitForConnection(15 * time.Second) {
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				// Logout needs the connection open: it has to run before Disconnect.
				unlinked = cli.Logout(ctx) == nil
				cancel()
			}
		}
		cli.Disconnect()
	}
	a.live.Store(false)
	a.cli.Store(nil)
	if a.db != nil {
		_ = a.db.Close()
		a.db = nil
	}
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if err := os.Remove(a.dbPath() + suffix); err != nil && !os.IsNotExist(err) {
			return nil, fmt.Errorf("no se pudo borrar la cuenta: %w", err)
		}
	}
	return map[string]bool{"unlinked": unlinked}, nil
}

// connected returns the client only if it can be used right now.
func (a *account) connected() (*whatsmeow.Client, error) {
	if cli := a.cli.Load(); cli != nil && cli.IsConnected() && cli.IsLoggedIn() {
		return cli, nil
	}
	return nil, errNotConnected
}
