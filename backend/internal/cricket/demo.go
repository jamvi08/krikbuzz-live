package cricket

func bat(name string) Player         { return Player{Name: name, Role: "bat"} }
func keeper(name string) Player      { return Player{Name: name, Role: "wk"} }
func all(name, bowls string) Player  { return Player{Name: name, Role: "all", Bowls: bowls} }
func bowl(name, bowls string) Player { return Player{Name: name, Role: "bowl", Bowls: bowls} }

// DemoID is the id of the demo match, which is always there.
const DemoID = "demo"

// DemoMatch is fictional on purpose. With real players an AI can leak career stats
// from its training; it knows nothing about these names except what we tell it.
// Each side needs at least 6 bowlers so the 4-over limit can never leave us stuck.
func DemoMatch() *Match {
	return &Match{
		ID:    DemoID,
		Title: "Konkan Kraits vs Deccan Dynamos",
		Venue: "Sahyadri Stadium",
		Overs: 20,
		Teams: [2]Team{
			{ID: "kok", Name: "Konkan Kraits", Short: "KOK", Players: []Player{
				bat("Ishaan Velkar"),
				bat("Rohan Naik"),
				bat("Advait Sawant"),
				keeper("Yash Gokhale"),
				bat("Tanmay Parab"),
				all("Neel Kadam", "pace"),
				all("Omkar Rane", "spin"),
				bowl("Sahil Mhatre", "pace"),
				bowl("Farhan Kazi", "spin"),
				bowl("Jai Tandel", "pace"),
				bowl("Kabir Dalvi", "pace"),
			}},
			{ID: "dec", Name: "Deccan Dynamos", Short: "DEC", Players: []Player{
				bat("Aarush Bodhan"),
				bat("Manav Rathi"),
				keeper("Nikhil Vemula"),
				bat("Devansh Kolli"),
				bat("Pranav Goud"),
				all("Tariq Ansari", "spin"),
				all("Vikram Sagar", "pace"),
				bowl("Zubin Shaikh", "spin"),
				bowl("Harsha Mudigonda", "pace"),
				bowl("Ritvik Alluri", "pace"),
				bowl("Kiran Palnati", "pace"),
			}},
		},
	}
}
