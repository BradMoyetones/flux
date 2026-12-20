package main

import (
	"cmp"
	"context"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

type messageEvent struct {
	Event   string   `json:"event"`
	Account string   `json:"account"`
	Message incoming `json:"message"`
}

type incoming struct {
	ID string `json:"messageId"`
	// Chat can be used as a recipient to answer in the same place.
	Chat     string    `json:"chat"`
	IsGroup  bool      `json:"isGroup"`
	Phone    string    `json:"phone"`
	Name     string    `json:"name"`
	Type     string    `json:"type"`
	Text     string    `json:"text"`
	FileName string    `json:"fileName"`
	SentAt   time.Time `json:"sentAt"`
}

// describe tells what a message says. The kind is empty for what nobody wrote as a message:
// reactions, votes, removals, encryption keys...
func describe(msg *waE2E.Message) (kind, text, fileName string) {
	switch {
	case msg.GetConversation() != "":
		return "text", msg.GetConversation(), ""
	case msg.GetExtendedTextMessage() != nil:
		return "text", msg.GetExtendedTextMessage().GetText(), ""
	case msg.GetImageMessage() != nil:
		return "image", msg.GetImageMessage().GetCaption(), ""
	case msg.GetVideoMessage() != nil:
		return "video", msg.GetVideoMessage().GetCaption(), ""
	case msg.GetPtvMessage() != nil:
		return "video", "", ""
	case msg.GetAudioMessage() != nil:
		return "audio", "", ""
	case msg.GetDocumentMessage() != nil:
		return "document", msg.GetDocumentMessage().GetCaption(), msg.GetDocumentMessage().GetFileName()
	case msg.GetStickerMessage() != nil:
		return "sticker", "", ""
	case msg.GetLocationMessage() != nil, msg.GetLiveLocationMessage() != nil:
		return "location", "", ""
	case msg.GetContactMessage() != nil, msg.GetContactsArrayMessage() != nil:
		return "contact", "", ""
	}
	return "", "", ""
}

// received turns an event into a new message from someone else in a chat or a group, or nil. What the
// account itself sends is left out, also from the phone: a flow that answers would answer itself.
func received(evt *events.Message) *incoming {
	info := &evt.Info
	isPerson := info.Chat.Server == types.DefaultUserServer || info.Chat.Server == types.HiddenUserServer
	if info.IsFromMe || evt.IsEdit || info.Edit != types.EditAttributeEmpty || evt.SourceWebMsg != nil ||
		(!isPerson && info.Chat.Server != types.GroupServer) || info.Chat.IsBot() || info.Sender.IsBot() {
		return nil
	}
	kind, text, fileName := describe(evt.Message)
	if kind == "" {
		return nil
	}
	return &incoming{
		ID: info.ID, Chat: info.Chat.ToNonAD().String(), IsGroup: !isPerson,
		Name: info.PushName, Type: kind, Text: text, FileName: fileName, SentAt: info.Timestamp,
	}
}

func (a *account) onMessage(cli *whatsmeow.Client, evt *events.Message) {
	msg := received(evt)
	if msg == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// WhatsApp may name people by an ID that hides their phone number (LID).
	person := evt.Info.Sender
	if person.Server == types.HiddenUserServer {
		person = evt.Info.SenderAlt
		if person.IsEmpty() {
			person, _ = cli.Store.LIDs.GetPNForLID(ctx, evt.Info.Sender.ToNonAD())
		}
	}
	if person = person.ToNonAD(); person.Server == types.DefaultUserServer {
		msg.Phone = "+" + person.User
		if !msg.IsGroup {
			msg.Chat = person.String()
		}
		if known, err := cli.Store.Contacts.GetContact(ctx, person); err == nil {
			msg.Name = cmp.Or(known.FullName, known.FirstName, msg.Name, known.PushName, known.BusinessName)
		}
	}
	a.m.out.write(messageEvent{Event: "message", Account: a.id, Message: *msg})
}
