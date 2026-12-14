package models

import (
	json "encoding/json"

	db "vocabtrainer/server/db"
)

// The trainer's per-person records, registered for copying one account's data
// to another (user_data.go) and for mirrors (mirror.go):
//
//   - progress: one card per word the person has acted on, keyed by user id
//     and word. A card has no id, owner or name field, so it has its own Copy
//     and its own MirrorPart. A word the target already has a card for keeps
//     the target's own card.
//   - daily_stats: one count per active day, keyed by user id and date. Copied
//     with a duplicate; never mirrored, because a mirror would mix two
//     people's days and streaks.
//   - settings: the person's training preferences. Copied (to an account with
//     none saved yet), never mirrored: how a person likes the app is theirs.
//
// Each part also moves with its account (vocab_transfer.go). invites are never
// copied or moved.
//
// Nothing here holds a credential or a secret. Sessions, keys, login links
// and two-factor secrets are the template's and are never copied.
func init() {
	RegisterUserData( UserData{
		Name: "progress" , Copy: copyProgress , Mirror: progressMirror{} ,
		Export: exportProgress , Import: importProgress , Left: leftProgress ,
	} )
	RegisterUserData( UserData{
		Name: "daily_stats" , Copy: copyDailyStats ,
		NotMirrored: "activity counts: each account keeps its own days and streak" ,
		Export: exportDailyStats , Import: importDailyStats , Left: leftDailyStats ,
	} )
	RegisterUserData( UserData{
		Name: "settings" , Copy: copySettings , NotMirrored: settingsNotMirrored ,
		Export: exportSettings , Import: importSettings , Left: leftSettings ,
	} )
	RegisterUserDataNotCopied( "invites" , "invite links are made by an admin for whoever joins through them, not kept by one person" )
}

// ownKeys is one account's records of a bucket: the key without the user id
// prefix, by that key.
func ownKeys( tx *db.Tx , bucket string , user_id uint64 , newItem func() any ) ( found map[ string ]any , err error ) {
	found = map[ string ]any{}
	prefix := string( userPrefix( user_id ) )
	err = tx.ForEach( bucket , newItem , func( key []byte , item any ) bool {
		if len( key ) >= 8 && string( key[ :8 ] ) == prefix { found[ string( key[ 8: ] ) ] = item }
		return true
	} )
	return
}

// copyProgress copies every card of from's that to has no card for.
func copyProgress( tx *db.Tx , from *User , to *User , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	theirs , err := ownKeys( tx , db.BucketProgress , from.ID , func() any { return &Card{} } )
	if err != nil { return }
	mine , err := ownKeys( tx , db.BucketProgress , to.ID , func() any { return &Card{} } )
	if err != nil { return }
	for word , item := range theirs {
		if _ , has := mine[ word ]; has {
			report.Clash( word )
			report.Skipped++
			continue
		}
		if err = tx.Put( db.BucketProgress , progressKey( to.ID , word ) , item.( *Card ) ); err != nil { return }
		report.Copied++
	}
	return
}

// copyDailyStats copies every day of from's that to has no count for. A day
// both have is kept as the target's, or added together under merge.
func copyDailyStats( tx *db.Tx , from *User , to *User , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	theirs , err := ownKeys( tx , db.BucketDailyStats , from.ID , func() any { return &DayStat{} } )
	if err != nil { return }
	mine , err := ownKeys( tx , db.BucketDailyStats , to.ID , func() any { return &DayStat{} } )
	if err != nil { return }
	for date , item := range theirs {
		stat := item.( *DayStat )
		if have , has := mine[ date ]; has {
			report.Clash( date )
			if options.OnNameClash != ClashMerge {
				report.Skipped++
				continue
			}
			kept := have.( *DayStat )
			kept.Known += stat.Known
			kept.Unknown += stat.Unknown
			kept.Skipped += stat.Skipped
			kept.New += stat.New
			if err = tx.Put( db.BucketDailyStats , dailyKey( to.ID , date ) , kept ); err != nil { return }
			report.Merged++
			continue
		}
		if err = tx.Put( db.BucketDailyStats , dailyKey( to.ID , date ) , stat ); err != nil { return }
		report.Copied++
	}
	return
}

// copySettings copies from's saved settings to an account with none saved.
func copySettings( tx *db.Tx , from *User , to *User , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	stored := &Settings{}
	if err = tx.Get( db.BucketSettings , settingsKey( from.ID ) , stored ); err != nil {
		if err == db.ErrNotFound { err = nil }
		return
	}
	existing := &Settings{}
	get_err := tx.Get( db.BucketSettings , settingsKey( to.ID ) , existing )
	if get_err == nil {
		report.Clash( "settings" )
		report.Skipped++
		return
	}
	if get_err != db.ErrNotFound {
		err = get_err
		return
	}
	if err = tx.Put( db.BucketSettings , settingsKey( to.ID ) , stored ); err != nil { return }
	report.Copied++
	return
}

// progressMirror keeps cards in step. A card's id in a mirror is its word, and
// its updated_at is when it was last answered, so the later answer wins.
type progressMirror struct{}

func ( progressMirror ) MirrorFields() ( fields MirrorFields ) {
	fields = MirrorFields{ NameField: "-" } // a card has no name
	return
}

// cardRecord is a card as a mirror sees it.
func cardRecord( card *Card ) ( record MirrorRecord ) {
	record = MirrorRecord{}
	body , _ := json.Marshal( card )
	json.Unmarshal( body , &record )
	record[ "id" ] , _ = json.Marshal( card.Word )
	record[ "updated_at" ] , _ = json.Marshal( card.LastSeenAt )
	return
}

func ( progressMirror ) MirrorList( tx *db.Tx , user *User ) ( records map[ string ]MirrorRecord , err error ) {
	records = map[ string ]MirrorRecord{}
	found , err := ownKeys( tx , db.BucketProgress , user.ID , func() any { return &Card{} } )
	if err != nil { return }
	for word , item := range found { records[ word ] = cardRecord( item.( *Card ) ) }
	return
}

func ( progressMirror ) MirrorWrite( tx *db.Tx , user *User , id string , record MirrorRecord , sync *MirrorSync ) ( new_id string , stored MirrorRecord , err error ) {
	card := &Card{}
	body , _ := json.Marshal( record )
	if err = json.Unmarshal( body , card ); err != nil { return }
	new_id = recordID( record )
	if id == "" {
		// A new copy: the word may already have a card of the account's own,
		// which is kept.
		existing := &Card{}
		get_err := tx.Get( db.BucketProgress , progressKey( user.ID , new_id ) , existing )
		if get_err == nil {
			err = ErrMirrorSkip
			return
		}
		if get_err != db.ErrNotFound {
			err = get_err
			return
		}
	}
	card.Word = new_id
	if err = tx.Put( db.BucketProgress , progressKey( user.ID , new_id ) , card ); err != nil { return }
	stored = cardRecord( card )
	return
}

func ( progressMirror ) MirrorDelete( tx *db.Tx , user *User , record MirrorRecord , sync *MirrorSync ) ( err error ) {
	err = tx.Delete( db.BucketProgress , progressKey( user.ID , recordID( record ) ) )
	return
}
