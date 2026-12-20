package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

func TestParseRecipient(t *testing.T) {
	for in, want := range map[string]string{
		"+57 300 123-4567":            "573001234567",
		"(57) 300.123.4567":           "573001234567",
		"120363000000000000@g.us":     "120363000000000000@g.us",
		"573001234567@s.whatsapp.net": "573001234567@s.whatsapp.net",
	} {
		jid, phone, err := parseRecipient(in)
		got := phone
		if phone == "" {
			got = jid.String()
		}
		if err != nil || got != want {
			t.Errorf("parseRecipient(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"", "123", "{{nodo.telefono}}", "@g.us", "57300abc4567"} {
		if _, _, err := parseRecipient(in); err == nil {
			t.Errorf("parseRecipient(%q) should fail", in)
		}
	}
}

func TestValidID(t *testing.T) {
	for _, id := range []string{"default", "Mi trabajo", "session-1700000000000", "teléfono"} {
		if !validID(id) {
			t.Errorf("%q should be valid", id)
		}
	}
	for _, id := range []string{"", "..", "../x", `a\b`, "a?b", "a#b", " a", strings.Repeat("a", 65)} {
		if validID(id) {
			t.Errorf("%q should be rejected", id)
		}
	}
}

// Offline-safe pass through the protocol: no account here reaches the network.
func TestProtocol(t *testing.T) {
	ready := make(chan struct{})
	close(ready)
	var buf bytes.Buffer
	out := &output{enc: json.NewEncoder(&buf)}
	m := &manager{dir: t.TempDir(), out: out, versionReady: ready, accounts: map[string]*account{}}

	if _, err := m.handle(request{Method: "start", Account: "../evil"}); err == nil {
		t.Error("an account must not escape the data folder")
	}
	if _, err := m.handle(request{Method: "start", Account: "a"}); err == nil {
		t.Error("starting an unlinked account without pairing should fail")
	}
	if _, err := m.handle(request{Method: "send_text", Account: "a", Params: json.RawMessage(`{"to":"+573001234567","text":"x"}`)}); err != errNotConnected {
		t.Errorf("sending while disconnected: got %v", err)
	}
	if res, err := m.handle(request{Method: "remove", Account: "a"}); err != nil || !res.(map[string]bool)["unlinked"] {
		t.Errorf("remove = %v, %v", res, err)
	}
	if buf.Len() != 0 {
		t.Errorf("unexpected events: %s", buf.String())
	}
}

func TestReceived(t *testing.T) {
	person, group := types.NewJID("573001234567", types.DefaultUserServer), types.NewJID("120363000000000000", types.GroupServer)
	hello := &waE2E.Message{Conversation: proto.String("hola")}
	event := func(chat types.JID, msg *waE2E.Message) *events.Message {
		return &events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: person}, ID: "1"}, Message: msg}
	}

	if got := received(event(person, hello)); got == nil || got.Text != "hola" || got.Type != "text" || got.IsGroup || got.Chat != person.String() {
		t.Errorf("a direct message = %+v", got)
	}
	if got := received(event(group, hello)); got == nil || !got.IsGroup || got.Chat != group.String() {
		t.Errorf("a group message = %+v", got)
	}
	invoice := &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{Caption: proto.String("mayo"), FileName: proto.String("f.pdf")}}
	if got := received(event(person, invoice)); got == nil || got.Type != "document" || got.Text != "mayo" || got.FileName != "f.pdf" {
		t.Errorf("a document = %+v", got)
	}

	mine, edited, history := event(person, hello), event(person, hello), event(person, hello)
	mine.Info.IsFromMe = true
	edited.IsEdit = true
	history.SourceWebMsg = &waWeb.WebMessageInfo{}
	for name, evt := range map[string]*events.Message{
		"sent by the account": mine,
		"an edit":             edited,
		"from the history":    history,
		"a status":            event(types.StatusBroadcastJID, hello),
		"a channel":           event(types.NewJID("1", types.NewsletterServer), hello),
		"a reaction":          event(person, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Text: proto.String("x")}}),
		"a removal":           event(person, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{}}),
	} {
		if got := received(evt); got != nil {
			t.Errorf("%s should not count: %+v", name, got)
		}
	}
}
