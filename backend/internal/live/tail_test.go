package live

import "testing"

func TestALineWaitsForItsBall(t *testing.T) {
	about := func(seqs ...int) (list []Entry) {
		list = []Entry{}
		for i, seq := range seqs {
			list = append(list, Entry{id: int64(i + 1), seq: seq})
		}
		return list
	}
	for _, c := range []struct {
		entries []Entry
		seq     int // the last ball this fan was sent
		want    int
	}{
		{about(38, 39, 40), 39, 2},
		{about(38, 39, 40), 40, 3},
		{about(40), 39, 0},
		{about(41, 40), 40, 0}, // in the order they were written
		{about(0, 0), 0, 2},    // chat is about no ball
		{about(), 7, 0},
	} {
		got := upTo(c.entries, c.seq)
		if len(got) != c.want {
			t.Errorf("after ball %d a fan gets %d of %+v, want %d", c.seq, len(got), c.entries, c.want)
		}
		if got == nil {
			t.Error("nothing yet must not look like never read")
		}
	}
	if upTo(nil, 5) != nil {
		t.Error("never read must stay that")
	}
}
