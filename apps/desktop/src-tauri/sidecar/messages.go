package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"mime"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

// WhatsApp suspends accounts that send in bursts.
const minSendGap = time.Second

// parseRecipient accepts a WhatsApp ID (groups and contacts) or a phone number with its country
// code, in which case it returns the digits for checking them against WhatsApp.
func parseRecipient(to string) (jid types.JID, phone string, err error) {
	to = strings.TrimSpace(to)
	if strings.Contains(to, "@") {
		jid, err = types.ParseJID(to)
		if err != nil || jid.User == "" {
			return types.JID{}, "", fmt.Errorf("el destinatario %q no es válido", to)
		}
		return jid, "", nil
	}
	for _, r := range to {
		if r >= '0' && r <= '9' {
			phone += string(r)
		} else if !strings.ContainsRune("+ -().", r) {
			return types.JID{}, "", fmt.Errorf("el número %q no es válido", to)
		}
	}
	if len(phone) < 7 || len(phone) > 15 {
		return types.JID{}, "", fmt.Errorf("el número %q no es válido: escríbelo con el código de país", to)
	}
	return types.JID{}, phone, nil
}

func (a *account) send(to string, timeout time.Duration, build func(context.Context, *whatsmeow.Client) (*waE2E.Message, error)) (any, error) {
	cli, err := a.connected()
	if err != nil {
		return nil, err
	}
	jid, phone, err := parseRecipient(to)
	if err != nil {
		return nil, err
	}
	a.sendMu.Lock()
	defer a.sendMu.Unlock()
	time.Sleep(minSendGap - time.Since(a.lastSend))

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	if phone != "" {
		// WhatsApp accepts messages to numbers that do not exist, and some countries use
		// an ID that differs from the phone number.
		found, err := cli.IsOnWhatsApp(ctx, []string{"+" + phone})
		if err != nil {
			return nil, fmt.Errorf("no se pudo comprobar el número +%s: %w", phone, err)
		}
		if len(found) == 0 || !found[0].IsIn {
			return nil, fmt.Errorf("el número +%s no tiene WhatsApp", phone)
		}
		jid = found[0].JID
	}
	msg, err := build(ctx, cli)
	if err != nil {
		return nil, err
	}
	resp, err := cli.SendMessage(ctx, jid, msg)
	a.lastSend = time.Now()
	if err != nil {
		return nil, fmt.Errorf("no se pudo enviar el mensaje: %w", err)
	}
	return map[string]any{"status": "success", "messageId": resp.ID, "to": jid.String(), "timestamp": resp.Timestamp}, nil
}

func (a *account) sendText(to, text string) (any, error) {
	if strings.TrimSpace(text) == "" {
		return nil, errors.New("el mensaje está vacío")
	}
	return a.send(to, time.Minute, func(context.Context, *whatsmeow.Client) (*waE2E.Message, error) {
		return &waE2E.Message{Conversation: proto.String(text)}, nil
	})
}

func (a *account) sendFile(to, path, caption string) (any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer el archivo: %w", err)
	}
	return a.send(to, 5*time.Minute, func(ctx context.Context, cli *whatsmeow.Client) (*waE2E.Message, error) {
		mimeType := cmp.Or(mime.TypeByExtension(strings.ToLower(filepath.Ext(path))), "application/octet-stream")
		kind := whatsmeow.MediaDocument
		switch {
		case strings.HasPrefix(mimeType, "image/"):
			kind = whatsmeow.MediaImage
		case strings.HasPrefix(mimeType, "video/"):
			kind = whatsmeow.MediaVideo
		}
		up, err := cli.Upload(ctx, data, kind)
		if err != nil {
			return nil, fmt.Errorf("no se pudo subir el archivo: %w", err)
		}
		size := proto.Uint64(uint64(len(data)))
		switch kind {
		case whatsmeow.MediaImage:
			return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
				Caption: &caption, Mimetype: &mimeType, URL: &up.URL, DirectPath: &up.DirectPath,
				MediaKey: up.MediaKey, FileEncSHA256: up.FileEncSHA256, FileSHA256: up.FileSHA256, FileLength: size,
			}}, nil
		case whatsmeow.MediaVideo:
			return &waE2E.Message{VideoMessage: &waE2E.VideoMessage{
				Caption: &caption, Mimetype: &mimeType, URL: &up.URL, DirectPath: &up.DirectPath,
				MediaKey: up.MediaKey, FileEncSHA256: up.FileEncSHA256, FileSHA256: up.FileSHA256, FileLength: size,
			}}, nil
		default:
			name := filepath.Base(path)
			return &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{
				Title: &name, FileName: &name, Caption: &caption, Mimetype: &mimeType, URL: &up.URL, DirectPath: &up.DirectPath,
				MediaKey: up.MediaKey, FileEncSHA256: up.FileEncSHA256, FileSHA256: up.FileSHA256, FileLength: size,
			}}, nil
		}
	})
}

type chat struct {
	JID   string `json:"jid"`
	Name  string `json:"name"`
	Phone string `json:"phone,omitempty"`
}

func sortedByName(chats []chat) []chat {
	slices.SortFunc(chats, func(a, b chat) int {
		return cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return chats
}

func (a *account) contacts() (any, error) {
	cli, err := a.connected()
	if err != nil {
		return nil, err
	}
	all, err := cli.Store.Contacts.GetAllContacts(context.Background())
	if err != nil {
		return nil, fmt.Errorf("no se pudieron leer los contactos: %w", err)
	}
	res := []chat{}
	for jid, c := range all {
		name := cmp.Or(c.FullName, c.FirstName, c.PushName, c.BusinessName)
		// Other ID types (LID) are the same people without their phone number.
		if name != "" && jid.Server == types.DefaultUserServer {
			res = append(res, chat{JID: jid.String(), Name: name, Phone: "+" + jid.User})
		}
	}
	return sortedByName(res), nil
}

func (a *account) groups() (any, error) {
	cli, err := a.connected()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	joined, err := cli.GetJoinedGroups(ctx)
	if err != nil {
		return nil, fmt.Errorf("no se pudieron leer los grupos: %w", err)
	}
	res := []chat{}
	for _, g := range joined {
		res = append(res, chat{JID: g.JID.String(), Name: cmp.Or(g.Name, g.JID.User)})
	}
	return sortedByName(res), nil
}
