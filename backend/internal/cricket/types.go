// Package cricket holds the rules of the game: what a ball is, how it changes the
// score, and a simulator that bowls realistic ones. It knows nothing about
// databases or networks, which is what makes it easy to test.
package cricket

import (
	"encoding/json"
	"fmt"
)

// Maybe is text that can be absent. Empty text becomes null in JSON.
type Maybe string

func (m Maybe) MarshalJSON() ([]byte, error) {
	if m == "" {
		return []byte("null"), nil
	}
	return json.Marshal(string(m))
}

// Kinds of extra. An ordinary ball has none.
const (
	Wide   = "wide"
	NoBall = "noball"
	Bye    = "bye"
	LegBye = "legbye"
)

// Ways to get out.
const (
	Bowled  = "bowled"
	Caught  = "caught"
	LBW     = "lbw"
	RunOut  = "runout"
	Stumped = "stumped"
)

// Player names are unique within a match, so the name doubles as the id.
type Player struct {
	// ID is that of the player's own page, which stays when they play another match or get
	// another name.
	ID    string `json:"id,omitempty"`
	Name  string `json:"name"`
	Role  string `json:"role"`            // bat, wk, all or bowl
	Bowls string `json:"bowls,omitempty"` // pace, spin or nothing
}

type Team struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Short   string   `json:"short"`
	Players []Player `json:"players"` // in batting order
}

type Match struct {
	ID    string  `json:"id"`
	Title string  `json:"title"`
	Venue string  `json:"venue"`
	Overs int     `json:"overs"`
	Teams [2]Team `json:"teams"`
}

// Team finds a team by its id.
func (m *Match) Team(id string) *Team {
	if m.Teams[0].ID == id {
		return &m.Teams[0]
	}
	return &m.Teams[1]
}

type Wicket struct {
	Kind    string `json:"kind"`
	Player  string `json:"player"`
	Fielder Maybe  `json:"fielder"`
}

type Score struct {
	Runs    int    `json:"runs"`
	Wickets int    `json:"wickets"`
	Overs   string `json:"overs"`
}

type Ball struct {
	Type    string `json:"type"` // always "ball"
	MatchID string `json:"matchId"`
	// Seq goes up by exactly 1 per ball and never resets, even when the match starts again.
	Seq int `json:"seq"`
	// Loop says which repeat of the match this is, starting at 1.
	Loop    int `json:"loop"`
	Innings int `json:"innings"`
	// Over is 1-based: the first over of an innings is over 1.
	Over int `json:"over"`
	// Ball is 1 to 6. A wide or no-ball carries the number of the legal ball it delayed.
	Ball       int     `json:"ball"`
	Batter     string  `json:"batter"`
	NonStriker string  `json:"nonStriker"`
	Bowler     string  `json:"bowler"`
	RunsBat    int     `json:"runsBat"`
	Extras     int     `json:"extras"`
	Extra      Maybe   `json:"extra"`
	Runs       int     `json:"runs"` // RunsBat + Extras
	Legal      bool    `json:"legal"`
	Wicket     *Wicket `json:"wicket"`
	Shot       Maybe   `json:"shot"`
	Zone       Maybe   `json:"zone"`
	Length     string  `json:"length"`
	Speed      int     `json:"speed"`
	Score      Score   `json:"score"` // the team score after this ball
	TS         string  `json:"ts"`
}

type Dismissal struct {
	Kind    string `json:"kind"`
	Bowler  string `json:"bowler"`
	Fielder Maybe  `json:"fielder"`
}

// String goes after "was", as in "Naik was lbw to Rao".
func (d *Dismissal) String() string {
	switch d.Kind {
	case Caught:
		return fmt.Sprintf("caught by %s off %s", d.Fielder, d.Bowler)
	case Stumped:
		return fmt.Sprintf("stumped by %s off %s", d.Fielder, d.Bowler)
	case RunOut:
		return fmt.Sprintf("run out by %s", d.Fielder)
	case LBW:
		return "lbw to " + d.Bowler
	}
	return "bowled by " + d.Bowler
}

type BatterLine struct {
	Name  string     `json:"name"`
	Runs  int        `json:"runs"`
	Balls int        `json:"balls"`
	Fours int        `json:"fours"`
	Sixes int        `json:"sixes"`
	Out   *Dismissal `json:"out"`
}

type BowlerLine struct {
	Name    string `json:"name"`
	Balls   int    `json:"balls"`
	Runs    int    `json:"runs"`
	Wickets int    `json:"wickets"`
	Maidens int    `json:"maidens"`
}

type Extras struct {
	Wide   int `json:"wide"`
	NoBall int `json:"noball"`
	Bye    int `json:"bye"`
	LegBye int `json:"legbye"`
}

type Over struct {
	Number   int      `json:"number"`
	Bowler   Maybe    `json:"bowler"`
	Runs     int      `json:"runs"`
	Conceded int      `json:"conceded"` // runs charged to the bowler
	Balls    []string `json:"balls"`    // short labels: 0, 4, W, wd
}

type WicketFall struct {
	Wicket int    `json:"wicket"`
	Runs   int    `json:"runs"`
	Overs  string `json:"overs"`
	Player string `json:"player"`
}

type Partnership struct {
	Runs  int `json:"runs"`
	Balls int `json:"balls"`
}

type Innings struct {
	Number      int          `json:"number"`
	Batting     string       `json:"batting"`
	Bowling     string       `json:"bowling"`
	Runs        int          `json:"runs"`
	Wickets     int          `json:"wickets"`
	Balls       int          `json:"balls"` // legal balls only
	Extras      Extras       `json:"extras"`
	Batters     []BatterLine `json:"batters"`
	Bowlers     []BowlerLine `json:"bowlers"`
	Striker     Maybe        `json:"striker"`
	NonStriker  Maybe        `json:"nonStriker"`
	FreeHit     bool         `json:"freeHit"`
	Over        Over         `json:"over"`     // in progress, or the last one bowled
	OverRuns    []int        `json:"overRuns"` // runs in each finished over; index 0 is over 1
	FallOf      []WicketFall `json:"fallOfWickets"`
	Partnership Partnership  `json:"partnership"`
	Target      *int         `json:"target"`
	Done        bool         `json:"done"`
}

// State is the whole scoreboard. It is never changed after it is built: Apply
// returns a new one, so any number of readers can share it without locks.
type State struct {
	MatchID string    `json:"matchId"`
	Loop    int       `json:"loop"`
	Seq     int       `json:"seq"` // the last ball applied
	Innings []Innings `json:"innings"`
	Result  Maybe     `json:"result"`
	// Points are what each player has earned in this match for the fans who picked them. A
	// player who has not done anything yet is missing.
	Points map[string]int `json:"points"`

	starts []start // of every over so far
}

func (s *State) Current() *Innings { return &s.Innings[len(s.Innings)-1] }
