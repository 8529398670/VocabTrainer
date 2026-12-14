package routes

import (
	json "encoding/json"
	testing "testing"
	time "time"

	fiber "github.com/gofiber/fiber/v3"

	apidoc "vocabtrainer/server/apidoc"
	db "vocabtrainer/server/db"
	encryption "vocabtrainer/server/encryption"
	models "vocabtrainer/server/models"
)

// The trainer's own parts in a transfer and a move (vocab_transfer.go):
// progress, daily_stats and settings move with their account, and the moved
// delete clears them at the source.

func seedVocab( t *testing.T , store *db.Store , user_id uint64 ) {
	t.Helper()
	now := time.Now().UTC()
	if _ , _ , err := models.RecordReview( store , user_id , "abate" , 9 , models.OutcomeKnown , now ); err != nil { t.Fatal( err ) }
	if _ , _ , err := models.RecordReview( store , user_id , "zeal" , 10 , models.OutcomeUnknown , now ); err != nil { t.Fatal( err ) }
	if err := models.RecordActivity( store , user_id , "2026-12-01" , models.OutcomeKnown , true ); err != nil { t.Fatal( err ) }
	if err := models.RecordActivity( store , user_id , "2026-12-02" , models.OutcomeUnknown , false ); err != nil { t.Fatal( err ) }
	settings := models.DefaultSettings()
	settings.Level = 5
	settings.RevealMode = models.RevealWord
	if err := models.SaveSettings( store , user_id , settings ); err != nil { t.Fatal( err ) }
}

func vocabStatuses( t *testing.T , store *db.Store , user_id uint64 ) ( statuses map[ string ]string ) {
	t.Helper()
	cards , err := models.ListCards( store , user_id )
	if err != nil { t.Fatal( err ) }
	statuses = map[ string ]string{}
	for _ , card := range cards { statuses[ card.Word ] = card.Status }
	return
}

func dayCount( t *testing.T , store *db.Store , user_id uint64 , date string ) ( stat *models.DayStat ) {
	t.Helper()
	stat = &models.DayStat{}
	err := store.Get( db.BucketDailyStats , append( encryption.Uint64ToBytes( user_id ) , date... ) , stat )
	if err == db.ErrNotFound { stat = nil ; return }
	if err != nil { t.Fatal( err ) }
	return
}

func TestVocabPartsMoveWithTheAccountAndLeaveTheSource( t *testing.T ) {
	fixture := newAuthFixture( t )
	owner , _ := controlOwner( t , fixture )
	to , target , _ := secondInstance( t , fixture )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	seedVocab( t , fixture.store , fixture.alice.ID )
	seedVocab( t , fixture.store , bob.ID )

	status , reply := send( t , owner , movePath( fixture.store.Scope() , fixture.alice.ID ) , fiber.Map{ "to_iid": to.IID } )
	if status != fiber.StatusOK || reply[ "source_deleted" ] != true { t.Fatalf( "%d %v" , status , reply ) }
	if got := part( t , reply , "progress" ); got[ "imported" ] != float64( 2 ) { t.Fatalf( "%v" , reply ) }
	if got := part( t , reply , "daily_stats" ); got[ "imported" ] != float64( 2 ) { t.Fatalf( "%v" , reply ) }
	if got := part( t , reply , "settings" ); got[ "imported" ] != float64( 1 ) { t.Fatalf( "%v" , reply ) }
	if behind := notTransferred( t , reply[ "not_transferred" ] ); behind[ "invites" ] == "" { t.Fatalf( "invites should stay behind: %v" , behind ) }

	moved_id := uint64( reply[ "user_id" ].( float64 ) )
	if got := vocabStatuses( t , target , moved_id ); len( got ) != 2 || got[ "abate" ] != models.StatusKnown || got[ "zeal" ] != models.StatusUnknown { t.Fatalf( "moved cards %v" , got ) }
	if stat := dayCount( t , target , moved_id , "2026-12-01" ); stat == nil || stat.Known != 1 || stat.New != 1 { t.Fatalf( "moved day %+v" , stat ) }
	if stat := dayCount( t , target , moved_id , "2026-12-02" ); stat == nil || stat.Unknown != 1 { t.Fatalf( "moved day %+v" , stat ) }
	settings , err := models.GetSettings( target , moved_id )
	if err != nil || settings.Level != 5 || settings.RevealMode != models.RevealWord { t.Fatalf( "moved settings %+v %v" , settings , err ) }

	// The source account and everything it kept are gone; Bob's are not.
	if _ , err = models.GetUser( fixture.store , fixture.alice.ID ); err == nil { t.Fatal( "the source account is still there" ) }
	if got := vocabStatuses( t , fixture.store , fixture.alice.ID ); len( got ) != 0 { t.Fatalf( "cards left at the source: %v" , got ) }
	if dayCount( t , fixture.store , fixture.alice.ID , "2026-12-01" ) != nil || dayCount( t , fixture.store , fixture.alice.ID , "2026-12-02" ) != nil { t.Fatal( "days left at the source" ) }
	var stored models.Settings
	if err = fixture.store.Get( db.BucketSettings , encryption.Uint64ToBytes( fixture.alice.ID ) , &stored ); err != db.ErrNotFound { t.Fatalf( "settings left at the source: %v" , err ) }
	if got := vocabStatuses( t , fixture.store , bob.ID ); len( got ) != 2 { t.Fatalf( "Bob's cards changed: %v" , got ) }
	if dayCount( t , fixture.store , bob.ID , "2026-12-01" ) == nil { t.Fatal( "Bob's days changed" ) }
}

func TestVocabImportKeepsWhatTheAccountHasAndMergesDays( t *testing.T ) {
	fixture := newAuthFixture( t )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	seedVocab( t , fixture.store , fixture.alice.ID )
	// Bob has his own card for one word, one of the days, and his settings.
	if _ , _ , err := models.RecordReview( fixture.store , bob.ID , "abate" , 9 , models.OutcomeUnknown , time.Now().UTC() ); err != nil { t.Fatal( err ) }
	if err := models.RecordActivity( fixture.store , bob.ID , "2026-12-01" , models.OutcomeSkip , false ); err != nil { t.Fatal( err ) }
	own := models.DefaultSettings()
	own.Level = 12
	if err := models.SaveSettings( fixture.store , bob.ID , own ); err != nil { t.Fatal( err ) }

	owner := fixture.signIn( t , fixture.owner.ID )
	_ , bundle , _ := exportBundle( t , fixture.app , owner , "" , fixture.alice.ID )
	status , reply := importBundle( t , fixture.app , owner , "" , bob.ID , "on_name_clash=merge" , bundle )
	if status != fiber.StatusOK { t.Fatalf( "%d %v" , status , reply ) }
	if got := part( t , reply , "progress" ); got[ "imported" ] != float64( 1 ) || got[ "skipped" ] != float64( 1 ) { t.Fatalf( "%v" , got ) }
	if got := part( t , reply , "daily_stats" ); got[ "imported" ] != float64( 1 ) || got[ "merged" ] != float64( 1 ) { t.Fatalf( "%v" , got ) }
	if got := part( t , reply , "settings" ); got[ "imported" ] != float64( 0 ) || got[ "skipped" ] != float64( 1 ) { t.Fatalf( "%v" , got ) }

	if got := vocabStatuses( t , fixture.store , bob.ID ); got[ "abate" ] != models.StatusUnknown || got[ "zeal" ] != models.StatusUnknown || len( got ) != 2 { t.Fatalf( "cards %v" , got ) }
	if stat := dayCount( t , fixture.store , bob.ID , "2026-12-01" ); stat == nil || stat.Skipped != 1 || stat.Known != 1 || stat.New != 1 { t.Fatalf( "merged day %+v" , stat ) }
	if settings , _ := models.GetSettings( fixture.store , bob.ID ); settings.Level != 12 { t.Fatalf( "Bob's settings were replaced: %+v" , settings ) }
	// Nothing changed at the source.
	if got := vocabStatuses( t , fixture.store , fixture.alice.ID ); len( got ) != 2 { t.Fatalf( "the source changed: %v" , got ) }

	// A dry run writes nothing.
	carol , _ := models.CreateUser( fixture.store , "Carol" , models.RoleUser )
	if status , reply = importBundle( t , fixture.app , owner , "" , carol.ID , "dry_run=true" , bundle ); status != fiber.StatusOK || reply[ "dry_run" ] != true { t.Fatalf( "%d %v" , status , reply ) }
	if got := vocabStatuses( t , fixture.store , carol.ID ); len( got ) != 0 { t.Fatalf( "a dry run kept %v" , got ) }
}

func TestVocabImportRefusesAMalformedRecord( t *testing.T ) {
	fixture := newAuthFixture( t )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	owner := fixture.signIn( t , fixture.owner.ID )
	manifest := bundleEntry{ Path: "manifest.json" , JSON: json.RawMessage( `{"format":1,"app":"{{app}}","exported_at":"2026-12-14T12:00:00Z","account":{"id":7,"display_name":"Dad","role":"user","expires_at":null},"parts":[{"name":"progress","records":2}],"not_transferred":[]}` ) }
	good := json.RawMessage( `{"word":"abate","tier":9,"status":"known","ease":2.5,"interval_days":1,"reps":1,"lapses":0}` )
	for name , bad := range map[ string ]string{
		"unknown status": `{"word":"zeal","tier":9,"status":"mastered","ease":2.5}` ,
		"no word":        `{"word":"  ","tier":9,"status":"known","ease":2.5}` ,
		"tier out of range": `{"word":"zeal","tier":99,"status":"known","ease":2.5}` ,
		"negative reps":  `{"word":"zeal","tier":9,"status":"known","ease":2.5,"reps":-1}` ,
	} {
		bundle := packBundle( t , []bundleEntry{ manifest , { Path: "parts/progress.jsonl" , JSONL: []json.RawMessage{ good , json.RawMessage( bad ) } } } )
		status , reply := importBundle( t , fixture.app , owner , "" , bob.ID , "" , bundle )
		if status != fiber.StatusBadRequest || reply[ "code" ] != apidoc.CodeBadBundle { t.Fatalf( "%s: %d %v" , name , status , reply ) }
		if got := vocabStatuses( t , fixture.store , bob.ID ); len( got ) != 0 { t.Fatalf( "%s: a refused import kept %v" , name , got ) }
	}
}
