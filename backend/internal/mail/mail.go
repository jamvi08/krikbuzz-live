// Package mail sends the few emails we send: codes that prove an email is yours, and invitations
// to look after a team.
package mail

import (
	"bytes"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"html/template"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Mailgun is where our emails go out.
type Mailgun struct {
	Key    string
	Domain string // the one that is set up at Mailgun; emails come from noreply@ there
	URL    string // https://api.mailgun.net, or https://api.eu.mailgun.net for a domain in the EU
}

// Message is one email. Text is for programs that do not show HTML.
type Message struct{ To, Subject, Text, HTML string }

var client = &http.Client{Timeout: 10 * time.Second}

func (m *Mailgun) Send(ctx context.Context, msg Message) error {
	form := url.Values{
		"from":    {"Krikbuzz Live <noreply@" + m.Domain + ">"},
		"to":      {msg.To},
		"subject": {msg.Subject},
		"text":    {msg.Text},
		"html":    {msg.HTML},
		// Nobody needs to know who opened it.
		"o:tracking": {"no"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.URL+"/v3/"+url.PathEscape(m.Domain)+"/messages", strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.SetBasicAuth("api", m.Key)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		// Their reason may repeat the address, and that does not belong in a log.
		reason, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("Mailgun said %d: %s", resp.StatusCode, strings.ReplaceAll(string(reason), msg.To, "(address)"))
	}
	return nil
}

// Reachable is false for addresses that never reach anyone. They are reserved for examples and
// tests, and too many emails that bounce would get all of ours thrown away.
func Reachable(email string) bool {
	_, domain, _ := strings.Cut(email, "@")
	if !strings.Contains(domain, ".") {
		return false
	}
	for _, end := range []string{"example.com", "example.org", "example.net", "test", "example", "invalid", "localhost", "local"} {
		if domain == end || strings.HasSuffix(domain, "."+end) {
			return false
		}
	}
	return true
}

//go:embed code.html
var codeHTML string
var codePage = template.Must(template.New("code").Parse(codeHTML))

// Code is the email with a code in it. Nothing in it was typed by a stranger, such as the name
// of the account: anyone can sign up with somebody else's address.
func Code(to, code, title, why string, life time.Duration) (Message, error) {
	if to == "" || code == "" {
		return Message{}, errors.New("a code needs somebody to go to")
	}
	facts := struct {
		Code, Title, Why string
		Minutes          int
	}{code, title, why, int(life.Minutes())}
	var page bytes.Buffer
	if err := codePage.Execute(&page, facts); err != nil {
		return Message{}, err
	}
	return Message{
		To: to, Subject: code + " is your Krikbuzz Live code", HTML: page.String(),
		Text: fmt.Sprintf("%s\n\n%s\n\n%s\n\nIt works for %d minutes. Never give it to anyone. If you did not ask for it, you can ignore this email.\n\nKrikbuzz Live\n",
			title, why, code, facts.Minutes),
	}, nil
}

//go:embed invite.html
var inviteHTML string
var invitePage = template.Must(template.New("invite").Parse(inviteHTML))

// Invitation says what somebody may do from now on, and how to start.
type Invitation struct{ Title, What, How, Link, Button string }

func Invite(to string, i Invitation) (Message, error) {
	if to == "" {
		return Message{}, errors.New("an invitation needs somebody to go to")
	}
	var page bytes.Buffer
	if err := invitePage.Execute(&page, i); err != nil {
		return Message{}, err
	}
	return Message{
		To: to, Subject: i.Title, HTML: page.String(),
		Text: fmt.Sprintf("%s\n\n%s\n\n%s\n\n%s\n\nIf you do not know what this is about, you can ignore this email.\n\nKrikbuzz Live\n", i.Title, i.What, i.How, i.Link),
	}, nil
}
