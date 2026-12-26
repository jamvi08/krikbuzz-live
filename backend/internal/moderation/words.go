package moderation

import (
	"regexp"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// These are only words that are abuse whatever surrounds them. Words that depend on the
// sentence are left to the AI. Each may be stretched (fuuuck) and have an English ending.
var words = []string{
	"fuck", "fuk", "fck", "fuq", "motherfuck", "shit", "bullshit", "bitch", "bastard", "asshole", "arsehole",
	"dickhead", "cunt", "whore", "slut", "wanker", "nigger", "nigga", "faggot", "retard", "kys", "stfu",
	"chutiya", "chutiye", "chutiyapa", "chutya", "madarchod", "maderchod", "behenchod", "bhenchod", "benchod", "bhosdike",
	"bhosdi", "bsdk", "gandu", "gaandu", "randi", "lavde", "lawde", "lauda", "lund", "jhaatu", "harami", "haramkhor", "haramzada", "haramzade",
	"चूतिया", "चुतिया", "मादरचोद", "बहनचोद", "भेनचोद", "भोसड़ी", "भोसड़ीके", "गांडू", "रंडी", "हरामी", "हरामखोर",
}

var phrases = []string{"kill yourself", "kill urself", "go die", "drop dead", "teri maa ki", "teri ma ki", "maa ki aankh"}

var (
	abuse       = regexp.MustCompile(wordPattern(words))
	disguises   = strings.NewReplacer("0", "o", "1", "i", "3", "e", "4", "a", "5", "s", "7", "t", "@", "a", "$", "s", "!", "i")
	latinAccent = func(r rune) bool { return r >= 0x0300 && r <= 0x036f }
)

func wordPattern(words []string) string {
	var stretched []string
	for _, word := range words {
		var b strings.Builder
		for _, letter := range norm.NFKD.String(word) {
			b.WriteRune(letter)
			b.WriteByte('+')
		}
		stretched = append(stretched, b.String())
	}
	// The i at the end is what is left of an exclamation mark.
	return `^(?:` + strings.Join(stretched, "|") + `)(?:s|z|y|er|ers|ed|ing|in|face|head)?i*$`
}

// HasAbuse is the instant check: it finds clear abuse words, also when they are
// disguised as f.u.c.k, sh1t or fuuuck. It looks at whole words, so that harmless ones
// that happen to contain another are left alone.
func HasAbuse(text string) bool {
	text = strings.Map(func(r rune) rune {
		if latinAccent(r) || unicode.Is(unicode.Cf, r) { // accents and invisible characters
			return -1
		}
		return unicode.ToLower(r)
	}, norm.NFKD.String(text))
	// "nice!" must not become "nicei", so each word is tried with and without the swap.
	for _, version := range []string{text, disguises.Replace(text)} {
		var all []string
		single := "" // letters on their own, which may spell something together
		for _, word := range append(strings.FieldsFunc(version, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsMark(r) }), "") {
			if len([]rune(word)) == 1 {
				single += word
				continue
			}
			if abuse.MatchString(word) || abuse.MatchString(single) {
				return true
			}
			single = ""
			all = append(all, word)
		}
		sentence := " " + strings.Join(all, " ") + " "
		for _, phrase := range phrases {
			if strings.Contains(sentence, " "+phrase+" ") {
				return true
			}
		}
	}
	return false
}
