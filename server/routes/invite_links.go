// The portal's invite-link contract (ProjectPortal's CROSS_PROJECT.md, the
// invite_links capability), served over this app's own invites.
//
// These are thin wrappers over models.Invite, the same records invite.go's
// /api/admin/invites screen routes and the /join page work on, so the link
// handed out here is the one the admin screen would hand out, and revoking
// it here is the same revoke. Only the field names differ: the contract says
// used / remaining / live / revoked where the screen says used_count /
// seats_left / usable.
package routes

import (
	sort "sort"
	time "time"

	fiber "github.com/gofiber/fiber/v3"

	logs "vocabtrainer/server/logs"
	models "vocabtrainer/server/models"
	security "vocabtrainer/server/security"
)

const inviteLinkLimits = "label must be 80 characters or fewer, uses 1-100, days 0-365 (0 for the default)"

// inviteLinkRow is an invite as the portal lists it. The credential is never
// in it: only its hash is stored.
type inviteLinkRow struct {
	ID        string    `json:"id"`
	Label     string    `json:"label"`
	MaxUses   int       `json:"max_uses"`
	Used      int       `json:"used"`
	Remaining int       `json:"remaining"`
	Live      bool      `json:"live"`
	Revoked   bool      `json:"revoked"`
	ExpiresAt time.Time `json:"expires_at"`
	Role      string    `json:"role" jsonschema:"enum=admin,enum=user,enum=viewer" jsonschema_description:"The role each person who joins gets (admin only for links made on the app's own screen)."`
}

func ( inviteLinkRow ) APIName() ( name string ) { name = "InviteLink"; return }

func newInviteLinkRow( record *models.InviteRecord ) ( row inviteLinkRow ) {
	invite := record.Invite
	row = inviteLinkRow{
		ID:        record.ID,
		Label:     invite.Label,
		MaxUses:   invite.MaxUses,
		Used:      invite.UsedCount,
		Remaining: invite.SeatsLeft(),
		Live:      invite.Usable() == nil,
		Revoked:   invite.Revoked(),
		ExpiresAt: invite.ExpiresAt.UTC(),
		Role:      invite.Role,
	}
	return
}

type listInviteLinksRequest struct {
	Page
}

type listInviteLinksReply struct {
	InviteLinks []inviteLinkRow `json:"invite_links"`
	Paged
}

// listInviteLinks is every invite, newest first, a page at a time.
//
// @route("GET /api/admin/invite-links", summary="List invite links",
//     tag="Invite links", role=ADMIN,
//     description="The app's invite links, newest first, a page at a time: label, places used and left, "
//         "expiry, role and whether each still works. The links themselves are never shown again after "
//         "creation. next is the offset of the following page, or null on the last one.",
// )
func ( handlers *Handlers ) listInviteLinks( c fiber.Ctx , in *listInviteLinksRequest ) ( reply *listInviteLinksReply , err error ) {
	records , err := models.ListInvites( handlers.store( c ) )
	if err != nil { return }
	sort.SliceStable( records , func( a int , b int ) bool {
		return records[ a ].Invite.CreatedAt.After( records[ b ].Invite.CreatedAt )
	} )
	rows := []inviteLinkRow{}
	for _ , record := range records {
		rows = append( rows , newInviteLinkRow( record ) )
	}
	reply = &listInviteLinksReply{}
	reply.InviteLinks , reply.Paged = cutPage( rows , in.Page )
	return
}

type inviteLinkRequest struct {
	Label   string `json:"label,omitempty" jsonschema:"maxLength=80" error:"label must be 80 characters or fewer, uses 1-100, days 0-365 (0 for the default)"`
	MaxUses int    `json:"max_uses" jsonschema:"minimum=1,maximum=100" error:"label must be 80 characters or fewer, uses 1-100, days 0-365 (0 for the default)"`
	Days    int    `json:"days,omitempty" jsonschema:"minimum=0,maximum=365" jsonschema_description:"How long the link lasts. 0 or left out: auth.invite_ttl_seconds." error:"label must be 80 characters or fewer, uses 1-100, days 0-365 (0 for the default)"`
	Role    string `json:"role,omitempty" jsonschema:"enum=user,enum=viewer,default=user" jsonschema_description:"The role each person who joins gets: user, or viewer (reads only). Left out: user. An admin link is made on the app's own screen, in a browser." error:"role must be user or viewer"`
}

type createdInviteLinkReply struct {
	inviteLinkRow
	JoinPath string `json:"join_path" jsonschema_description:"The link to hand out, shown in this response only. A credential: treat it like a password."`
}

// createInviteLink mints an invite and answers with its path, the only time
// it is shown.
//
// @route("POST /api/admin/invite-links", summary="Create an invite link",
//     tag="Invite links", role=ADMIN, status=201,
//     description="One link for a group: each person who opens it joins as a new account with role (user, "
//         "the default, viewer or admin), up to max_uses people, for days days (0: auth.invite_ttl_seconds).",
// )
func ( handlers *Handlers ) createInviteLink( c fiber.Ctx , in *inviteLinkRequest ) ( reply *createdInviteLinkReply , err error ) {
	if models.ValidInviteUses( in.MaxUses ) == false || models.ValidInviteLabel( in.Label ) == false || in.Days < 0 || in.Days > 365 {
		err = refuse( fiber.StatusBadRequest , inviteLinkLimits )
		return
	}
	role := in.Role
	if role == "" { role = models.RoleUser }
	if role != models.RoleUser && role != models.RoleViewer {
		err = refuse( fiber.StatusBadRequest , "role must be user or viewer" )
		return
	}
	ttl := handlers.cfg().InviteTTL
	if in.Days > 0 { ttl = time.Duration( in.Days ) * 24 * time.Hour }
	admin := security.UserFrom( c )
	invite_id , credential , err := models.IssueInvite( handlers.store( c ) , admin.ID , role , in.Label , in.MaxUses , ttl )
	if err != nil { return }
	invite , err := models.GetInvite( handlers.store( c ) , invite_id )
	if err != nil { return }
	handlers.audit( c , logs.KindAdmin , "invite link created" , fiber.Map{ "invite_id": invite_id , "role": role , "max_uses": in.MaxUses } )
	reply = &createdInviteLinkReply{
		inviteLinkRow: newInviteLinkRow( &models.InviteRecord{ ID: invite_id , Invite: invite } ),
		JoinPath:      "/join/" + credential,
	}
	return
}

type linkIDPath struct {
	LinkID string `json:"link_id" path:"link_id" jsonschema:"minLength=1,maxLength=64" jsonschema_description:"The link's id, from GET /api/admin/invite-links." error:"invalid link id"`
}

// revokeInviteLink switches an invite off. The accounts it made keep working.
//
// @route("POST /api/admin/invite-links/{link_id}/revoke", summary="Switch off an invite link",
//     tag="Invite links", role=ADMIN, errors=(404,),
//     description="Stop an invite link from letting anyone else join. Accounts it already made keep working.",
// )
func ( handlers *Handlers ) revokeInviteLink( c fiber.Ctx , in *linkIDPath ) ( reply *okReply , err error ) {
	if _ , get_err := models.GetInvite( handlers.store( c ) , in.LinkID ); get_err != nil {
		err = refuse( fiber.StatusNotFound , "no such invite link" )
		return
	}
	if err = models.RevokeInvite( handlers.store( c ) , in.LinkID ); err != nil { return }
	handlers.audit( c , logs.KindAdmin , "invite link revoked" , fiber.Map{ "invite_id": in.LinkID } )
	reply = &okReply{ Ok: true }
	return
}
