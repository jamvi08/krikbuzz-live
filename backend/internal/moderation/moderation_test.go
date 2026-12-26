package moderation

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/jamvi08/krikbuzz-live/backend/internal/ai"
)

type samples struct{ Fine, Abusive []string }

func load(t *testing.T) (s samples) {
	t.Helper()
	data, err := os.ReadFile("testdata/messages.json")
	if err == nil {
		err = json.Unmarshal(data, &s)
	}
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestWordList(t *testing.T) {
	for _, text := range append(load(t).Fine,
		"Nice!!", "Scunthorpe fans are here", "class shot", "what a cocktail of a bowling attack", "A B C D E",
		"pass it to the bowler", "4 5 5 runs", "he has grit", "shift the field", "the Dickens of cricket", "a bit of a", "",
		"हम जीतेंगे", "क्या छक्का मारा", "mishit to cover", "Assist from Randhir", "go diesel",
	) {
		if HasAbuse(text) {
			t.Errorf("wrongly blocked: %q", text)
		}
	}
	for _, text := range []string{
		"fuck", "FUCK this", "fuuuuck", "f u c k", "f.u.c.k", "f-u-c-k off", "what the fück", "ｆｕｃｋ", "fu\u200bck", "fucking hell",
		"sh1t", "$hit umpire", "bullsh!t", "you b1tch!", "motherfucker", "@sshole", "Tu CHUTIYA hai", "madarchod", "bh3nchod", "r3tard",
		"kill yourself", "just go   die", "oye, teri maa ki aankh", "चूतिया है तू", "भोसड़ीके",
	} {
		if !HasAbuse(text) {
			t.Errorf("not caught: %q", text)
		}
	}
}

// Asks the real models about every sample. It uses the free daily limit, so it only runs when
// asked for: npm run check:moderation
func TestPolicyWithRealAI(t *testing.T) {
	key := os.Getenv("GROQ_API_KEY")
	if os.Getenv("CHECK_AI") == "" || key == "" {
		t.Skip("set CHECK_AI=1 and GROQ_API_KEY to run this")
	}
	s := load(t)
	for _, model := range Models {
		t.Run(model.ID, func(t *testing.T) {
			t.Parallel()
			client := &ai.Client{Providers: ai.Providers(key, ""), PerTry: 10 * time.Second, Models: []ai.Model{model}}
			var list []numbered
			for i := range max(len(s.Fine), len(s.Abusive)) { // alternating, so that no order gives it away
				for _, group := range [][]string{s.Fine, s.Abusive} {
					if i < len(group) {
						list = append(list, numbered{len(list) + 1, group[i]})
					}
				}
			}
			data, _ := json.Marshal(list)
			var verdict struct{ Abusive []int }
			if err := client.Ask(t.Context(), ai.Request{Rules: policy, Data: string(data), Schema: schema, MaxTokens: 900}, &verdict); err != nil {
				t.Fatal(err)
			}
			caught := map[int]bool{}
			for _, id := range verdict.Abusive {
				caught[id] = true
			}
			fine := map[string]bool{}
			for _, text := range s.Fine {
				fine[text] = true
			}
			missed := 0
			for _, m := range list {
				if fine[m.Text] && caught[m.ID] {
					t.Errorf("wrongly blocked: %q", m.Text)
				}
				if !fine[m.Text] && !caught[m.ID] {
					missed++
					t.Logf("missed: %q", m.Text)
				}
			}
			if missed > 2 {
				t.Errorf("missed %d of %d", missed, len(s.Abusive))
			}
		})
	}
}
