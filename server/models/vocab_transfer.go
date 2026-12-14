package models

import (
	math "math"
	sort "sort"
	strings "strings"
	time "time"

	corpus "vocabtrainer/server/corpus"
	db "vocabtrainer/server/db"
)

// The trainer's own parts in a transfer or a move (transfer.go). Progress,
// daily_stats and settings each belong to one person alone, so they move:
// Export writes them, Import takes them as a copy does (user_data_app.go: a
// word or a day the account already has keeps its own, a day is added up
// under merge, saved settings fill an account that has none), and Left
// removes them at the source once the account is deleted as moved.
//
// A card names its word, never an id: the words are the corpus embedded in
// the program (server/corpus), the same in every instance of this app, so a
// card means the same word wherever it lands and nothing is renumbered. There
// are no per-person decks. invites stay NotCopied and get no Left: they are
// made by an admin for whoever joins, and the plain delete leaves them.
//
// The plain delete does not remove these three parts either (it never has).
// A moved delete does, so the source keeps no copy of what moved.

// maxCardWord bounds a card's word, far above any word in the corpus.
const maxCardWord = 200

// validCard says whether a card in a bundle could have been written by the
// app: the word is named, the status is one of the three lists, and the
// scheduler's numbers are in the ranges it keeps them in.
func validCard( card *Card ) ( result bool ) {
	word := strings.ToLower( strings.TrimSpace( card.Word ) )
	result = word != "" && len( word ) <= maxCardWord &&
		( card.Status == StatusKnown || card.Status == StatusUnknown || card.Status == StatusSkipped ) &&
		( card.PreviousStatus == "" || card.PreviousStatus == StatusKnown || card.PreviousStatus == StatusUnknown ) &&
		( card.Tier == 0 || ( card.Tier >= corpus.TierMin && card.Tier <= corpus.TierMax ) ) &&
		card.Reps >= 0 && card.Lapses >= 0 &&
		finiteWithin( card.Ease , 0 , 100 ) &&
		finiteWithin( card.IntervalDays , 0 , 1000000 )
	return
}

func finiteWithin( value float64 , low float64 , high float64 ) ( result bool ) {
	result = math.IsNaN( value ) == false && math.IsInf( value , 0 ) == false && value >= low && value <= high
	return
}

func exportProgress( tx *db.Tx , user *User , out *PartWriter ) ( err error ) {
	found , err := ownKeys( tx , db.BucketProgress , user.ID , func() any { return &Card{} } )
	if err != nil { return }
	// ForEach walks the bucket by key, so the map is rebuilt in the same
	// order both times; sort anyway so the two passes agree.
	words := sortedKeys( found )
	for _ , word := range words {
		if err = out.Write( found[ word ].( *Card ) ); err != nil { return }
	}
	return
}

func importProgress( tx *db.Tx , user *User , in *PartReader , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	card := &Card{}
	for in.Next( card ) {
		if validCard( card ) == false {
			err = BadBundle( "progress: not a valid card" )
			return
		}
		made := *card
		made.Word = strings.ToLower( strings.TrimSpace( card.Word ) )
		key := progressKey( user.ID , made.Word )
		existing := &Card{}
		get_err := tx.Get( db.BucketProgress , key , existing )
		if get_err == nil {
			report.Clash( made.Word )
			report.Skipped++
			card = &Card{}
			continue
		}
		if get_err != db.ErrNotFound {
			err = get_err
			return
		}
		if err = tx.Put( db.BucketProgress , key , &made ); err != nil { return }
		report.Copied++
		card = &Card{}
	}
	return
}

func leftProgress( tx *db.Tx , user *User ) ( err error ) {
	prefix := string( userPrefix( user.ID ) )
	_ , err = tx.DeleteWhere( db.BucketProgress , func() any { return &Card{} } , func( key []byte , item any ) bool {
		return len( key ) >= 8 && string( key[ :8 ] ) == prefix
	} )
	return
}

func validDayStat( stat *DayStat ) ( result bool ) {
	_ , parse_err := time.Parse( "2006-01-02" , stat.Date )
	result = parse_err == nil && stat.Known >= 0 && stat.Unknown >= 0 && stat.Skipped >= 0 && stat.New >= 0
	return
}

func exportDailyStats( tx *db.Tx , user *User , out *PartWriter ) ( err error ) {
	found , err := ownKeys( tx , db.BucketDailyStats , user.ID , func() any { return &DayStat{} } )
	if err != nil { return }
	for _ , date := range sortedKeys( found ) {
		if err = out.Write( found[ date ].( *DayStat ) ); err != nil { return }
	}
	return
}

// importDailyStats is copyDailyStats on the bundle's days: a day the account
// has keeps its own, or the counts are added together under merge.
func importDailyStats( tx *db.Tx , user *User , in *PartReader , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	stat := &DayStat{}
	for in.Next( stat ) {
		if validDayStat( stat ) == false {
			err = BadBundle( "daily_stats: not a valid day" )
			return
		}
		key := dailyKey( user.ID , stat.Date )
		kept := &DayStat{}
		get_err := tx.Get( db.BucketDailyStats , key , kept )
		switch {
		case get_err == nil:
			report.Clash( stat.Date )
			if options.OnNameClash != ClashMerge {
				report.Skipped++
				break
			}
			kept.Known += stat.Known
			kept.Unknown += stat.Unknown
			kept.Skipped += stat.Skipped
			kept.New += stat.New
			if err = tx.Put( db.BucketDailyStats , key , kept ); err != nil { return }
			report.Merged++
		case get_err == db.ErrNotFound:
			made := *stat
			if err = tx.Put( db.BucketDailyStats , key , &made ); err != nil { return }
			report.Copied++
		default:
			err = get_err
			return
		}
		stat = &DayStat{}
	}
	return
}

func leftDailyStats( tx *db.Tx , user *User ) ( err error ) {
	prefix := string( userPrefix( user.ID ) )
	_ , err = tx.DeleteWhere( db.BucketDailyStats , func() any { return &DayStat{} } , func( key []byte , item any ) bool {
		return len( key ) >= 8 && string( key[ :8 ] ) == prefix
	} )
	return
}

func exportSettings( tx *db.Tx , user *User , out *PartWriter ) ( err error ) {
	stored := &Settings{}
	err = tx.Get( db.BucketSettings , settingsKey( user.ID ) , stored )
	if err == db.ErrNotFound { err = nil ; return }
	if err != nil { return }
	err = out.Write( stored )
	return
}

// importSettings gives an account with none saved the bundle's, repaired the
// way a read of them repairs any record (normalise). An account that has its
// own keeps them.
func importSettings( tx *db.Tx , user *User , in *PartReader , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	incoming := &Settings{}
	for in.Next( incoming ) {
		if incoming.Level < corpus.TierMin || incoming.Level > corpus.TierMax {
			err = BadBundle( "settings: not valid settings" )
			return
		}
		made := *incoming
		made.normalise()
		existing := &Settings{}
		get_err := tx.Get( db.BucketSettings , settingsKey( user.ID ) , existing )
		if get_err == nil {
			report.Clash( "settings" )
			report.Skipped++
		} else if get_err == db.ErrNotFound {
			if err = tx.Put( db.BucketSettings , settingsKey( user.ID ) , &made ); err != nil { return }
			report.Copied++
		} else {
			err = get_err
			return
		}
		incoming = &Settings{}
	}
	return
}

func leftSettings( tx *db.Tx , user *User ) ( err error ) {
	err = tx.Delete( db.BucketSettings , settingsKey( user.ID ) )
	if err == db.ErrNotFound { err = nil }
	return
}

// sortedKeys is a map's keys in order, so an export writes the same lines in
// the same order on both of its passes.
func sortedKeys( found map[ string ]any ) ( keys []string ) {
	keys = make( []string , 0 , len( found ) )
	for key := range found { keys = append( keys , key ) }
	sort.Strings( keys )
	return
}
