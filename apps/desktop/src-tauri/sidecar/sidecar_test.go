package main

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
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
