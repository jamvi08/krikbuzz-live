package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	_ "image/png" // to read them
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/jamvi08/krikbuzz-live/backend/internal/cricket"
	"github.com/jamvi08/krikbuzz-live/backend/internal/roster"
	"github.com/jamvi08/krikbuzz-live/backend/internal/store"
)

// Teams and players: the pages that fans see, and what the admin and the owners of teams can do
// with them.

const (
	maxPhoto = 600 << 10 // the portal sends much smaller ones
	maxFile  = 900 << 10
	widest   = 1200 // pixels
	smallest = 64
)

func (a *API) roster(r chi.Router) {
	r.Get("/teams", a.allTeams) // also to set up a match with
	r.With(adminOnly).Post("/teams", a.addTeam)
	r.Route("/teams/{team}", func(r chi.Router) {
		r.Use(a.ownTeam)
		r.Patch("/", a.editTeam)
		r.Put("/photo", a.setPhoto)
		r.Delete("/photo", a.setPhoto)
		r.Post("/lineup", a.setLineup)
		r.Group(func(r chi.Router) {
			r.Use(adminOnly)
			r.Delete("/", a.deleteTeam)
			r.Get("/owners", a.owners)
			r.Post("/owners", a.addOwner)
			r.Delete("/owners/{user}", a.removeOwner)
		})
	})
	r.Post("/players", a.addPlayer)
	r.Route("/players/{player}", func(r chi.Router) {
		r.Use(a.ownPlayer)
		r.Put("/", a.editPlayer)
		r.Delete("/", a.deletePlayer)
		r.Put("/photo", a.setPhoto)
		r.Delete("/photo", a.setPhoto)
		r.With(adminOnly).Get("/scores", a.uploadedScores)
		r.With(adminOnly).Delete("/scores/{score}", a.deleteScore)
	})
	r.With(adminOnly).Get("/files/{kind}", a.download)
	r.With(adminOnly).Post("/files", a.upload)
}

// teamMate is what a list needs to know about a player.
type teamMate struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Role  string `json:"role"`
	Bowls string `json:"bowls,omitempty"`
	Photo string `json:"photo"`
	Shirt *int   `json:"shirt"`
	// Playing: in the eleven that the next match starts with.
	Playing bool `json:"playing"`
}

type squad struct {
	ID      string          `json:"id"`
	Name    string          `json:"name"`
	Short   string          `json:"short"`
	Photo   string          `json:"photo"`
	Details *roster.Details `json:"details,omitempty"` // only on the page of the team
	Players []teamMate      `json:"players"`
}

func squadOf(t *roster.Team) squad {
	s := squad{ID: t.ID, Name: t.Name, Short: t.Short, Photo: t.Photo, Players: make([]teamMate, len(t.Players))}
	for i, p := range t.Players {
		s.Players[i] = teamMate{p.ID, p.Name, p.Role, p.Bowls, p.Photo, p.Shirt, p.Playing}
	}
	return s
}

// allTeams also says which of them somebody may change, unless that is all of them.
func (a *API) allTeams(w http.ResponseWriter, r *http.Request) {
	var more map[string]any
	if user := currentUser(r); user.Role != store.RoleAdmin {
		own, err := a.Store.TeamsOf(r.Context(), user.ID)
		if err != nil {
			broken(w, r, err)
			return
		}
		more = map[string]any{"own": own}
	}
	a.showTeams(w, r, http.StatusOK, more)
}

// team is the page of a team.
func (a *API) team(w http.ResponseWriter, r *http.Request) {
	a.showTeam(w, r, http.StatusOK, chi.URLParam(r, "team"), nil)
}

func (a *API) showTeam(w http.ResponseWriter, r *http.Request, status int, id string, more map[string]any) {
	page, err := a.Store.TeamPage(r.Context(), id)
	if err != nil {
		refuse(w, r, err)
		return
	}
	team := squadOf(&page.Team)
	team.Details = page.Team.Details
	answer := map[string]any{"team": team, "matches": page.Matches, "results": page.Results, "record": page.Record}
	for name, value := range more {
		answer[name] = value
	}
	reply(w, status, answer)
}

// showTeams answers with all teams, and with something else if there is more to say.
func (a *API) showTeams(w http.ResponseWriter, r *http.Request, status int, more map[string]any) {
	teams, err := a.Store.Teams(r.Context())
	if err != nil {
		broken(w, r, err)
		return
	}
	list := make([]squad, len(teams))
	for i := range teams {
		list[i] = squadOf(&teams[i])
	}
	answer := map[string]any{"teams": list}
	for name, value := range more {
		answer[name] = value
	}
	reply(w, status, answer)
}

// teams is the same for fans, who can wait half a minute for something new.
func (a *API) teams(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "public, max-age=30")
	a.showTeams(w, r, http.StatusOK, nil)
}

func (a *API) player(w http.ResponseWriter, r *http.Request) {
	profile, err := a.Store.Profile(r.Context(), chi.URLParam(r, "player"))
	if err != nil {
		refuse(w, r, err)
		return
	}
	reply(w, http.StatusOK, profile)
}

func (a *API) olderScores(w http.ResponseWriter, r *http.Request) {
	before, err := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if err != nil || before < 1 {
		fail(w, http.StatusBadRequest, "before must be the id of a score.")
		return
	}
	list, more, err := a.Store.OlderScores(r.Context(), chi.URLParam(r, "player"), before)
	if err != nil {
		broken(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]any{"scores": list, "more": more})
}

// photo answers with a picture. The address changes with the picture, so it can be kept forever.
func (a *API) photo(w http.ResponseWriter, r *http.Request) {
	id, isPhoto := strings.CutSuffix(chi.URLParam(r, "photo"), ".jpg")
	var data []byte
	var err error
	if isPhoto {
		data, err = a.Store.Photo(r.Context(), id)
	}
	switch {
	case err != nil:
		broken(w, r, err)
	case data == nil:
		fail(w, http.StatusNotFound, "There is no such picture.")
	default:
		h := w.Header()
		h.Set("Content-Type", "image/jpeg")
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Length", strconv.Itoa(len(data)))
		w.Write(data)
	}
}

func (a *API) addTeam(w http.ResponseWriter, r *http.Request) {
	var team roster.Team
	if !read(w, r, &team) {
		return
	}
	err := team.Clean()
	if err == nil {
		team.ID, err = a.Store.AddTeam(r.Context(), team)
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	a.showTeams(w, r, http.StatusCreated, map[string]any{"id": team.ID})
}

func (a *API) editTeam(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name, Short string
		// Order has the ids of the players as they bat, and Playing those of the eleven. What is
		// left out stays as it is.
		Order, Playing []string
		Details        *roster.Details
	}
	if !read(w, r, &body) {
		return
	}
	team := roster.Team{ID: chi.URLParam(r, "team"), Name: body.Name, Short: body.Short, Details: body.Details}
	err := team.Clean()
	if err == nil && team.Details != nil {
		err = team.Details.Clean()
	}
	var changed []string
	if err == nil {
		changed, err = a.Store.EditTeam(r.Context(), team, store.Eleven{Order: body.Order, Playing: body.Playing})
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	a.allChanged(r.Context(), changed)
	a.showTeam(w, r, http.StatusOK, team.ID, nil)
}

func (a *API) allChanged(ctx context.Context, matches []string) {
	for _, id := range matches {
		a.changed(ctx, id)
	}
}

func (a *API) deleteTeam(w http.ResponseWriter, r *http.Request) {
	if err := a.Store.DeleteTeam(r.Context(), chi.URLParam(r, "team")); err != nil {
		refuse(w, r, err)
		return
	}
	a.showTeams(w, r, http.StatusOK, nil)
}

func (a *API) addPlayer(w http.ResponseWriter, r *http.Request) {
	var p roster.Player
	if !read(w, r, &p) || !a.owns(w, r, p.TeamID) {
		return
	}
	err := p.Clean()
	if err == nil {
		p.ID, err = a.Store.AddPlayer(r.Context(), p)
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	a.showTeam(w, r, http.StatusCreated, p.TeamID, map[string]any{"id": p.ID})
}

func (a *API) editPlayer(w http.ResponseWriter, r *http.Request) {
	var p roster.Player
	if !read(w, r, &p) {
		return
	}
	p.ID = chi.URLParam(r, "player")
	err := p.Clean()
	var changed []string
	if err == nil {
		changed, err = a.Store.EditPlayer(r.Context(), p, currentUser(r).Role == store.RoleAdmin)
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	a.allChanged(r.Context(), changed)
	a.player(w, r)
}

func (a *API) deletePlayer(w http.ResponseWriter, r *http.Request) {
	if err := a.Store.DeletePlayer(r.Context(), chi.URLParam(r, "player")); err != nil {
		refuse(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]bool{"deleted": true})
}

// setPhoto takes the picture of a player or a team, as it is and not in JSON.
func (a *API) setPhoto(w http.ResponseWriter, r *http.Request) {
	team, player := chi.URLParam(r, "team"), chi.URLParam(r, "player")
	id, data := "", []byte(nil)
	if r.Method == http.MethodPut {
		raw, ok := take(w, r, maxPhoto, "This picture is too big. It can have 600 KB.")
		if !ok {
			return
		}
		var err error
		if data, err = redraw(raw); err != nil {
			refuse(w, r, err)
			return
		}
		hash := sha256.Sum256(data)
		id = hex.EncodeToString(hash[:10])
	}
	if err := a.Store.SetPhoto(r.Context(), team != "", team+player, id, data); err != nil {
		refuse(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]string{"photo": id})
}

func take(w http.ResponseWriter, r *http.Request, most int64, tooBig string) ([]byte, bool) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, most))
	if _, big := errors.AsType[*http.MaxBytesError](err); big {
		fail(w, http.StatusRequestEntityTooLarge, tooBig)
		return nil, false
	}
	if err != nil {
		return nil, false // the caller has gone
	}
	return data, true
}

// redraw makes a new picture out of the one that was sent. So nothing else that was in the file,
// such as where a photo was taken, gets to fans.
func redraw(raw []byte) ([]byte, error) {
	size, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, cricket.Refused("This is not a picture that we can read. Use a JPEG or PNG.")
	}
	if min(size.Width, size.Height) < smallest || max(size.Width, size.Height) > widest {
		return nil, cricket.Refused("The picture has to be 64 to 1200 pixels wide and high.")
	}
	picture, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, cricket.Refused("This picture is damaged.")
	}
	canvas := image.NewRGBA(image.Rect(0, 0, size.Width, size.Height))
	draw.Draw(canvas, canvas.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(canvas, canvas.Bounds(), picture, picture.Bounds().Min, draw.Over)
	var out bytes.Buffer
	err = jpeg.Encode(&out, canvas, &jpeg.Options{Quality: 82})
	return out.Bytes(), err
}

func (a *API) uploadedScores(w http.ResponseWriter, r *http.Request) {
	list, err := a.Store.UploadedScores(r.Context(), chi.URLParam(r, "player"))
	if err != nil {
		broken(w, r, err)
		return
	}
	scores := make([]roster.Score, len(list))
	for i, line := range list {
		scores[i] = line.Score
	}
	reply(w, http.StatusOK, map[string]any{"scores": scores})
}

func (a *API) deleteScore(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "score"), 10, 64)
	if err == nil {
		err = a.Store.DeleteScore(r.Context(), chi.URLParam(r, "player"), id)
	}
	if err != nil {
		broken(w, r, err)
		return
	}
	a.uploadedScores(w, r)
}

// download answers with a file of everything there is, to change and upload again.
func (a *API) download(w http.ResponseWriter, r *http.Request) {
	kind := chi.URLParam(r, "kind")
	var data []byte
	var err error
	switch kind {
	case roster.Players:
		var teams []roster.Team
		teams, err = a.Store.Teams(r.Context())
		data = roster.WritePlayers(teams)
	case roster.Scores:
		var list []roster.ScoreLine
		list, err = a.Store.UploadedScores(r.Context(), "")
		data = roster.WriteScores(list)
	default:
		fail(w, http.StatusNotFound, "There are files with players and with scores.")
		return
	}
	if err != nil {
		broken(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="krikbuzz-`+kind+`.csv"`)
	w.Write(data)
}

// upload reads a file with players or scores. Without ?save=1 it only says what would happen.
func (a *API) upload(w http.ResponseWriter, r *http.Request) {
	data, ok := take(w, r, maxFile, "This file is too big. It can have 900 KB.")
	if !ok {
		return
	}
	file, err := roster.Read(data)
	var report *store.Report
	if err == nil {
		report, err = a.Store.Upload(r.Context(), file, r.URL.Query().Get("save") == "1")
	}
	if err != nil {
		refuse(w, r, err)
		return
	}
	reply(w, http.StatusOK, report)
}
