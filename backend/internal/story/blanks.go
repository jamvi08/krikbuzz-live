// Package story has an AI write about the match: a line for every ball and a summary of
// every innings.
//
// The AI never writes a name or a number itself. It writes blanks, such as "{batter} moves
// to {runs}", and this package fills them from the match. A text that breaks the rule, or
// says something the ball does not, is thrown away. That is what makes it impossible for a
// made-up number to reach a fan, instead of merely unlikely.
package story

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Blanks are the names and numbers a text may use.
type Blanks map[string]string

var blank = regexp.MustCompile(`\{[^{}]*\}`)

// fill puts the values in, after checking that the text uses only blanks that exist.
func (b Blanks) fill(text string) (string, error) {
	var unknown error
	filled := blank.ReplaceAllStringFunc(text, func(name string) string {
		value := b[name[1:len(name)-1]]
		if value == "" {
			unknown = fmt.Errorf("there is no %s", name)
		}
		return value
	})
	if unknown == nil && strings.ContainsAny(filled, "{}") {
		unknown = errors.New("a blank is not closed")
	}
	words := strings.Fields(filled)
	for i := range len(words) - 1 {
		if unknown == nil && words[i] == words[i+1] {
			unknown = fmt.Errorf("%q comes twice in a row", words[i]) // such as "{balls} balls"
		}
	}
	return filled, unknown
}

var article = regexp.MustCompile(`(?i)\b(a|an) \{`)

func uses(text, name string) bool { return strings.Contains(text, "{"+name+"}") }

// numberWords are numbers in disguise. Each is allowed only where it is the truth.
var numberWords = map[string]int{
	"zero": 0, "nought": 0, "nil": 0, "duck": 0,
	"one": 1, "single": 1, "two": 2, "couple": 2, "brace": 2, "double": 2, "twice": 2, "three": 3, "triple": 3, "hat-trick": 3,
	"four": 4, "five": 5, "six": 6, "sixe": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "dozen": 12,
	"thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
	"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "fiftie": 50, "half-century": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
	"hundred": 100, "century": 100, "centurie": 100, "ton": 100, "thousand": 1000,
}

// beyond are words about things that are in no ball: people around the match, what came
// before it, and whether a player is a he or a she.
var beyond = set(`crowd stands stadium spectators fans dugout pavilion official gap gaps misfield captain skipper coach umpire review drs helmet gloves
	career debut record history season tournament league ipl cup yesterday tomorrow today morning evening rain sun weather
	he she his her him hers himself herself man-of-the-match`)

func set(words string) map[string]bool {
	in := map[string]bool{}
	for _, w := range strings.Fields(words) {
		in[w] = true
	}
	return in
}

// wordsOf splits a text without its blanks into words. A hyphen belongs to a word, so
// "mid-wicket" is not a wicket.
func wordsOf(text string) []string {
	return strings.FieldsFunc(blank.ReplaceAllString(text, " , "), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '-' && r != '\'' && r != '’'
	})
}

// honest checks the rules that hold for every text. numbers are the ones that may be
// written as a word. known has every word we have seen inside a sentence: a word with a
// capital that is not among them may be a name, and names only come from blanks.
func honest(text string, longest int, numbers []int, known map[string]bool) error {
	if n := utf8.RuneCountInString(text); n < 12 || n > longest {
		return fmt.Errorf("%d characters long", n)
	}
	if strings.ContainsAny(blank.ReplaceAllString(text, ""), "\n—–;*_#\"") || strings.Contains(text, "...") {
		return errors.New("has punctuation we do not use")
	}
	if article.MatchString(text) {
		return errors.New(`has "a" or "an" before a blank`) // "a 84 runs"
	}
	words := wordsOf(text)
	for i, word := range words {
		plain := strings.ToLower(strings.Trim(word, "-'’"))
		if strings.ContainsFunc(word, unicode.IsDigit) {
			return fmt.Errorf("has the number %s", word)
		}
		if beyond[plain] {
			return fmt.Errorf("%q is not in the data", plain)
		}
		// Also "fours", "sixty-eight" and "six-hitting". Only on its own is "one" often no number.
		for _, part := range append(strings.Split(plain, "-"), plain) {
			n, isNumber := numberWords[strings.TrimSuffix(part, "s")]
			if !isNumber || slices.Contains(numbers, n) {
				continue
			}
			if n == 1 && part == "one" && (i+1 == len(words) || !countable[strings.ToLower(words[i+1])]) {
				continue
			}
			return fmt.Errorf("has the number %s", word)
		}
		stranger := func(part string) bool { return !known[part] }
		if first, _ := utf8.DecodeRuneInString(word); unicode.IsUpper(first) && !known[plain] &&
			slices.ContainsFunc(strings.Split(plain, "-"), stranger) {
			return fmt.Errorf("%s may be a name", word)
		}
	}
	return nil
}

var countable = set("run runs ball balls wicket wickets over overs bye byes more")
