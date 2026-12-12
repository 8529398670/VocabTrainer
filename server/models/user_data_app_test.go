package models

import (
	testing "testing"
	time "time"
)

// The trainer's own parts for copying and mirroring (user_data_app.go).

func TestCopyingAccountCopiesProgressStatsAndSettings( t *testing.T ) {
	store := testStore( t )
	alice , _ := CreateUser( store , "Alice" , RoleUser )
	bob , _ := CreateUser( store , "Bob" , RoleUser )
	when := time.Date( 2026 , 3 , 1 , 9 , 0 , 0 , 0 , time.UTC )
	RecordReview( store , alice.ID , "ephemeral" , 8 , OutcomeKnown , when )
	RecordReview( store , alice.ID , "lucid" , 8 , OutcomeUnknown , when )
	RecordReview( store , bob.ID , "lucid" , 8 , OutcomeKnown , when )
	RecordActivity( store , alice.ID , "2026-03-01" , OutcomeKnown , true )
	settings := DefaultSettings()
	settings.Level = 11
	if err := SaveSettings( store , alice.ID , settings ); err != nil { t.Fatal( err ) }

	report , err := CopyUserData( store , bob.ID , alice.ID , 0 , CopyOptions{} )
	if err != nil { t.Fatal( err ) }
	counts := map[ string ]PartReport{}
	for _ , part := range report.Parts { counts[ part.Name ] = part }
	if counts[ "progress" ].Copied != 1 || counts[ "progress" ].Skipped != 1 { t.Errorf( "progress: %+v" , counts[ "progress" ] ) }
	if counts[ "daily_stats" ].Copied != 1 || counts[ "settings" ].Copied != 1 { t.Errorf( "parts: %+v" , counts ) }

	// Bob has Alice's word he lacked, and keeps his own card for the word both had.
	if card , err := GetCard( store , bob.ID , "ephemeral" ); err != nil || card.Status != StatusKnown { t.Errorf( "ephemeral: %v %+v" , err , card ) }
	if card , _ := GetCard( store , bob.ID , "lucid" ); card == nil || card.Status != StatusKnown { t.Errorf( "bob's own card was replaced: %+v" , card ) }
	if stat , _ := GetDayStat( store , bob.ID , "2026-03-01" ); stat == nil || stat.Known != 1 { t.Errorf( "stat: %+v" , stat ) }
	if got , _ := GetSettings( store , bob.ID ); got.Level != 11 { t.Errorf( "level %d" , got.Level ) }
	// Alice keeps everything.
	if cards , _ := ListCards( store , alice.ID ); len( cards ) != 2 { t.Errorf( "alice has %d cards" , len( cards ) ) }

	// A dry run counts and writes nothing.
	carol , _ := CreateUser( store , "Carol" , RoleUser )
	dry , err := CopyUserData( store , carol.ID , alice.ID , 0 , CopyOptions{ DryRun: true } )
	if err != nil { t.Fatal( err ) }
	if len( dry.Parts ) == 0 { t.Error( "a dry run reports its parts" ) }
	if cards , _ := ListCards( store , carol.ID ); len( cards ) != 0 { t.Errorf( "a dry run wrote %d cards" , len( cards ) ) }
}

func TestAMirrorKeepsCardsInStepAndNeverMirrorsSettingsOrStats( t *testing.T ) {
	store := testStore( t )
	alice , _ := CreateUser( store , "Alice" , RoleUser )
	bob , _ := CreateUser( store , "Bob" , RoleUser )
	when := time.Date( 2026 , 3 , 1 , 9 , 0 , 0 , 0 , time.UTC )
	RecordReview( store , alice.ID , "ephemeral" , 8 , OutcomeKnown , when )
	RecordActivity( store , alice.ID , "2026-03-01" , OutcomeKnown , true )

	mirror , err := CreateMirror( store , alice.ID , bob.ID , false , ClashSuffix , 0 )
	if err != nil { t.Fatal( err ) }
	if card , _ := GetCard( store , bob.ID , "ephemeral" ); card == nil { t.Fatal( "the first sync copied no card" ) }
	if stats , _ := ListDayStats( store , bob.ID ); len( stats ) != 0 { t.Errorf( "day counts were mirrored: %v" , stats )}
	left := map[ string ]bool{}
	for _ , part := range mirror.NotMirrored { left[ part.Name ] = true }
	if !left[ "daily_stats" ] || !left[ "settings" ] { t.Errorf( "not mirrored: %v" , mirror.NotMirrored ) }

	// A later answer reaches the copy; forgetting the word removes it.
	RecordReview( store , alice.ID , "ephemeral" , 8 , OutcomeUnknown , when.Add( time.Hour ) )
	if _ , err = SyncMirror( store , mirror.ID ); err != nil { t.Fatal( err ) }
	if card , _ := GetCard( store , bob.ID , "ephemeral" ); card == nil || card.Status != StatusUnknown { t.Errorf( "the change did not arrive: %+v" , card ) }
	if err = ForgetCard( store , alice.ID , "ephemeral" ); err != nil { t.Fatal( err ) }
	if _ , err = SyncMirror( store , mirror.ID ); err != nil { t.Fatal( err ) }
	if card , _ := GetCard( store , bob.ID , "ephemeral" ); card != nil { t.Errorf( "the forgotten word stayed: %+v" , card ) }
}
