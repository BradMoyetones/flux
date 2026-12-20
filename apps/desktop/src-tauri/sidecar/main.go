// WhatsApp sidecar: one process for every account, driven by Flux over stdin/stdout.
//
// Protocol, one JSON object per line:
//
//	in:  {"id":1,"method":"start","account":"work","params":{"pair":true}}
//	out: {"id":1,"result":...}  or  {"id":1,"error":"..."}
//	out: {"event":"state","account":"work","state":"awaiting_qr","qr":"..."}
//	out: {"event":"message","account":"work","message":{"chat":"...","text":"..."}}
//
// It exits when stdin closes, so it never outlives the app.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store"
	_ "modernc.org/sqlite"
)

type request struct {
	ID      uint64          `json:"id"`
	Method  string          `json:"method"`
	Account string          `json:"account"`
	Params  json.RawMessage `json:"params"`
}

type response struct {
	ID     uint64 `json:"id"`
	Result any    `json:"result,omitempty"`
	Error  string `json:"error,omitempty"`
}

type stateEvent struct {
	Event   string `json:"event"`
	Account string `json:"account"`
	State   string `json:"state"`
	Reason  string `json:"reason,omitempty"`
	QR      string `json:"qr,omitempty"`
	Phone   string `json:"phone,omitempty"`
	Name    string `json:"name,omitempty"`
}

// output writes whole lines: responses and events come from many goroutines.
type output struct {
	mu  sync.Mutex
	enc *json.Encoder
}

func (o *output) write(v any) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if err := o.enc.Encode(v); err != nil {
		log.Printf("Could not write to stdout: %v", err)
	}
}

func main() {
	dataDir := flag.String("data-dir", "", "Folder with one SQLite database per account")
	flag.Parse()
	if *dataDir == "" {
		log.Fatal("Missing required flag: --data-dir")
	}
	if err := os.MkdirAll(*dataDir, 0o700); err != nil {
		log.Fatalf("Could not create the data folder: %v", err)
	}

	out := &output{enc: json.NewEncoder(os.Stdout)}
	// whatsmeow's logger prints to os.Stdout, which belongs to the protocol.
	os.Stdout = os.Stderr

	// After sleep or a network change, do not wait the default 3 minutes to reconnect.
	whatsmeow.KeepAliveMaxFailTime = time.Minute

	versionReady := make(chan struct{})
	go keepWhatsAppVersionFresh(versionReady)

	serve(os.Stdin, out, &manager{dir: *dataDir, out: out, versionReady: versionReady, accounts: map[string]*account{}})
}

// WhatsApp drops clients that report an outdated version, without saying why. Asking for
// the current one keeps the app connecting between whatsmeow updates; until that works
// (e.g. offline), the version bundled with whatsmeow is used.
func keepWhatsAppVersionFresh(ready chan<- struct{}) {
	for first := true; ; first = false {
		wait := 12 * time.Hour
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		version, err := whatsmeow.GetLatestVersion(ctx, nil)
		cancel()
		if err == nil {
			store.SetWAVersion(*version)
		} else {
			log.Printf("Could not get the current WhatsApp version: %v", err)
			wait = time.Minute
		}
		if first {
			close(ready)
		}
		time.Sleep(wait)
	}
}

func serve(in io.Reader, out *output, m *manager) {
	dec := json.NewDecoder(in)
	for {
		var req request
		if err := dec.Decode(&req); err != nil {
			if !errors.Is(err, io.EOF) {
				log.Printf("Unreadable request, closing: %v", err)
			}
			m.closeAll()
			return
		}
		go func() {
			result, err := m.handle(req)
			if err != nil {
				out.write(response{ID: req.ID, Error: err.Error()})
				return
			}
			out.write(response{ID: req.ID, Result: result})
		}()
	}
}

func (m *manager) handle(req request) (any, error) {
	acc, err := m.account(req.Account)
	if err != nil {
		return nil, err
	}
	var p struct {
		Pair    bool   `json:"pair"`
		To      string `json:"to"`
		Text    string `json:"text"`
		Path    string `json:"path"`
		Caption string `json:"caption"`
	}
	if len(req.Params) > 0 {
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return nil, fmt.Errorf("parámetros inválidos: %w", err)
		}
	}

	switch req.Method {
	case "start":
		return nil, acc.start(p.Pair)
	case "stop":
		return nil, acc.stop()
	case "remove":
		return acc.remove()
	case "send_text":
		return acc.sendText(p.To, p.Text)
	case "send_file":
		return acc.sendFile(p.To, p.Path, p.Caption)
	case "contacts":
		return acc.contacts()
	case "groups":
		return acc.groups()
	default:
		return nil, fmt.Errorf("método desconocido: %s", req.Method)
	}
}
