// Page logic for the account + admin screen this template ships with.
//
// Most projects will replace much of this file. What is worth keeping is the
// shape: load the language file, ask /api/me once, then branch on
// authenticated/role. Do not re-check the session anywhere else -- the server
// is the authority, and a second client-side notion of "am I logged in" is
// how the two drift apart.
//
// New screens belong in their own file under /js/ with their own init(),
// rather than being appended here until this becomes the monolith the rest of
// the project is organised to avoid.

const App = {
  currentUser: null,

  // admin and instance_admin both have an admin's powers (spec INST-25).
  isAdminRole( role ) {
    return role === "admin" || role === "instance_admin";
  },

  // The ladder, as the server keeps it (spec INST-26): nobody acts on the
  // owner; only the owner on an instance admin; an instance admin or the
  // owner on an admin; any admin on a user or a viewer. The server checks
  // again; this only decides which buttons to offer.
  mayManage( user ) {
    const me = this.currentUser;
    if ( user.owner ) return false;
    if ( me.is_owner ) return true;
    if ( user.role === "instance_admin" ) return false;
    if ( user.role === "admin" ) return me.account_role === "instance_admin";
    return true;
  },

  // Shell.boot has already loaded the language file, confirmed the session
  // and revealed the page by the time this runs, so this file only has to
  // render the account screen. Nothing here re-checks whether the user is
  // signed in -- the server is the authority, and a second client-side
  // notion of "am I logged in" is how the two drift apart.
  async init() {
    await this.renderSignedIn( Shell.user );
  },

  async renderSignedIn( me ) {
    this.currentUser = me;
    Dom.text( Dom.get( "who-am-i" ) , me.display_name + " (" + me.role + ")" );
    Dom.get( "display-name" ).value = me.display_name;

    Dom.get( "rename-form" ).addEventListener( "submit" , this.onRename.bind( this ) );
    Dom.get( "logout-button" ).addEventListener( "click" , this.onLogout.bind( this ) );

    // The owner's seat in an instance has no login link of its own (spec
    // INST-21); it comes and goes through the Instances screen instead.
    Dom.show( Dom.get( "device-panel" ) , me.kind !== "owner" );
    Dom.get( "my-link-button" ).addEventListener( "click" , this.onMyLink.bind( this ) );
    Dom.get( "my-link-cancel-button" ).addEventListener( "click" , this.onCancelMyLink.bind( this ) );
    Dom.get( "my-link-copy-button" ).addEventListener( "click" , function () {
      App.copyFrom( "my-link-value" , "my-link-copied" );
    } );

    // Someone looking through a view link sees none of how this account signs
    // in: its cards carry data-sign-in and are hidden, and the server refuses
    // the keys it would list (security.viewLinkHidden).
    const viewing = Boolean( me.viewing );

    // Two-factor sign-in: the card, or the seat's note (two_factor.js).
    TwoFactor.init( me );
    if ( !viewing ) await Keys.init( me );
    // The ProjectPortal card: the owner's only, and portal.js checks that.
    // In the control session, Connect needs two-factor on when
    // instances.owner_two_factor_required is set (routes/portal.go).
    if ( !viewing ) await Portal.init( me );
    // Links that show this account read-only, without a sign-in.
    await ViewLinks.init( me );
    // The owner's seat gets the way back to the Instances screen. The
    // control session's Instances screen is owner.html, not this page.
    if ( me.scope !== "c" ) await Instances.init( me );

    if ( !this.isAdminRole( me.role ) || me.scope === "c" ) return;

    Dom.show( Dom.get( "admin-panel" ) , true );
    Mirrors.init();
    Dom.get( "create-user-form" ).addEventListener( "submit" , this.onCreateUser.bind( this ) );
    Dom.get( "copy-link-button" ).addEventListener( "click" , this.onCopyLink.bind( this ) );

    Dom.show( Dom.get( "invite-panel" ) , true );
    Dom.get( "create-invite-form" ).addEventListener( "submit" , this.onCreateInvite.bind( this ) );
    Dom.get( "copy-invite-button" ).addEventListener( "click" , this.onCopyInvite.bind( this ) );

    await this.refreshUsers();
    await this.refreshInvites();
  },

  async onRename( event ) {
    event.preventDefault();
    const value = Dom.get( "display-name" ).value.trim();
    try {
      await Api.rename( value );
      this.currentUser.display_name = value;
      Dom.text( Dom.get( "who-am-i" ) , value + " (" + this.currentUser.role + ")" );
      Dom.flash( Dom.get( "rename-saved" ) );
    } catch ( error ) {
      this.showError( error.message );
    }
  },

  async onLogout() {
    try {
      await Api.logout();
    } catch ( error ) {
      // Even if the call failed, reloading lands on the signed-out page,
      // which is the honest state to show.
    }
    window.location.href = "/";
  },

  // --- your own login link ----------------------------------------------

  // An empty request asks for the default: one use, a short lifetime. Making
  // one stops any link this account could still use.
  async onMyLink() {
    try {
      const made = await Api.createMyLoginLink();
      const minutes = Math.max( 1 , Math.round( made.expires_in_seconds / 60 ) );
      Dom.text( Dom.get( "my-link-notice" ) , I18n.format( "account.device_notice" , { minutes: minutes } ) );
      Dom.text( Dom.get( "my-link-value" ) , window.location.origin + made.login_path );
      Dom.show( Dom.get( "my-link-box" ) , true );
      Dom.show( Dom.get( "my-link-cancel-button" ) , true );
    } catch ( error ) {
      this.showError( error.message );
    }
  },

  async onCancelMyLink() {
    try {
      await Api.cancelMyLoginLink();
      Dom.show( Dom.get( "my-link-box" ) , false );
      Dom.show( Dom.get( "my-link-cancel-button" ) , false );
      Dom.flash( Dom.get( "my-link-cancelled" ) );
    } catch ( error ) {
      this.showError( error.message );
    }
  },

  async onCreateUser( event ) {
    event.preventDefault();
    const name = Dom.get( "new-name" ).value.trim();
    const role = Dom.get( "new-role" ).value;
    try {
      const created = await Api.createUser( name , role );
      this.showLoginLink( created.login_path );
      Dom.get( "new-name" ).value = "";
      await this.refreshUsers();
    } catch ( error ) {
      this.showError( error.message );
    }
  },

  // The server returns a path, not a full URL: behind a reverse proxy it does
  // not reliably know its own public origin, whereas the browser always does.
  showLoginLink( loginPath ) {
    Dom.text( Dom.get( "login-link-value" ) , window.location.origin + loginPath );
    Dom.show( Dom.get( "login-link-box" ) , true );
  },

  async onCopyLink() {
    await this.copyFrom( "login-link-value" , "copied-notice" );
  },

  // Shared by both copy buttons, so the secure-context fallback below has one
  // implementation rather than one per kind of link.
  async copyFrom( valueId , noticeId ) {
    const source = Dom.get( valueId );
    try {
      await navigator.clipboard.writeText( source.textContent );
      Dom.flash( Dom.get( noticeId ) );
    } catch ( error ) {
      // clipboard access needs a secure context, so plain-http local runs
      // land here. Selecting the text is a serviceable fallback.
      const range = document.createRange();
      range.selectNodeContents( source );
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange( range );
    }
  },

  // --- invite links -----------------------------------------------------

  async onCreateInvite( event ) {
    event.preventDefault();
    const label = Dom.get( "invite-label" ).value.trim();
    const role = Dom.get( "invite-role" ).value;
    const uses = parseInt( Dom.get( "invite-uses" ).value , 10 );
    try {
      const created = await Api.createInvite( label , role , uses );
      this.showInviteLink( created );
      Dom.get( "invite-label" ).value = "";
      await this.refreshInvites();
    } catch ( error ) {
      this.showError( error.message );
    }
  },

  // Like a login link, the server hands back a path and the browser supplies
  // the origin -- behind a reverse proxy the server does not reliably know
  // its own, and a confidently wrong host is worse than no host. The notice
  // states the seat count, because an invite for 3 and an invite for 30 look
  // identical once it is just a URL on the clipboard.
  showInviteLink( created ) {
    Dom.text( Dom.get( "invite-link-notice" ) ,
      I18n.format( "invites.link_notice" , {
        uses: created.max_uses,
        days: Math.max( 1 , Math.round( created.expires_in_seconds / 86400 ) ),
      } ) );
    Dom.text( Dom.get( "invite-link-value" ) , window.location.origin + created.join_path );
    Dom.show( Dom.get( "invite-link-box" ) , true );
  },

  async onCopyInvite() {
    await this.copyFrom( "invite-link-value" , "invite-copied-notice" );
  },

  async refreshInvites() {
    const body = Dom.get( "invites-table" ).querySelector( "tbody" );
    let invites = [];
    try {
      invites = await Api.listInvites();
    } catch ( error ) {
      this.showError( error.message );
      return;
    }

    Dom.clear( body );
    Dom.show( Dom.get( "invites-empty" ) , invites.length === 0 );

    invites.forEach( function ( invite ) {
      // "used / total", which is the number an admin actually wants: how
      // many places are still going, at a glance.
      const uses = I18n.format( "invites.uses_value" , {
        used: invite.used_count,
        total: invite.max_uses,
      } );
      const status = invite.usable
        ? I18n.get( "invites.status_live" )
        : I18n.get( "invites.status_" + invite.reason );

      // Only a live link can be withdrawn. One already full, expired or
      // revoked has nothing left to take back, so the button is left off
      // rather than shown doing nothing.
      const actions = [];
      if ( invite.usable ) {
        actions.push( Dom.el( "button" , {
          class: "secondary small",
          text: I18n.get( "invites.revoke_button" ),
          on: { click: async function () {
            if ( window.confirm( I18n.get( "invites.revoke_confirm" ) ) === false ) return;
            try {
              await Api.revokeInvite( invite.id );
              await App.refreshInvites();
            } catch ( error ) { App.showError( error.message ); }
          } },
        } ) );
      }

      // createElement + textContent throughout: the label is admin-written,
      // but it is still stored input and gets the same treatment as a
      // display name. See the note at the top of dom.js.
      body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { text: invite.label || I18n.get( "invites.no_label" ) } ),
        Dom.el( "td" , { text: uses } ),
        Dom.el( "td" , { text: invite.role } ),
        Dom.el( "td" , { text: status } ),
        Dom.el( "td" , { children: [
          Dom.el( "div" , { class: "row-actions" , children: actions } ),
        ] } ),
      ] } ) );
    } );
  },

  async refreshUsers() {
    const body = Dom.get( "users-table" ).querySelector( "tbody" );
    let users = [];
    try {
      users = await Api.listUsers();
    } catch ( error ) {
      this.showError( error.message );
      return;
    }

    Dom.clear( body );
    users.forEach( function ( user ) {
      const statusKey = user.disabled ? "admin.status_disabled" : "admin.status_active";

      // Links follow the ladder (App.mayManage): nobody reissues the owner's,
      // and the server refuses the rest anyway.
      const mayLink = !user.owner && ( user.id === App.currentUser.id || App.mayManage( user ) );
      const reissueButton = !mayLink ? null : Dom.el( "button" , {
        class: "secondary small",
        text: I18n.get( "admin.reissue_button" ),
        on: { click: async function () {
          try {
            const issued = await Api.reissueLogin( user.id );
            App.showLoginLink( issued.login_path );
          } catch ( error ) { App.showError( error.message ); }
        } },
      } );

      // Only for someone who lost their phone and their recovery codes. Who
      // may reset whom follows the ladder; the owner's is shell-only
      // (manage reset-2fa).
      const resetButton = !( user.two_factor && App.mayManage( user ) ) ? null : Dom.el( "button" , {
        class: "secondary small",
        text: I18n.get( "admin.reset_two_factor_button" ),
        on: { click: async function () {
          const question = I18n.get( "admin.reset_two_factor_confirm" ).replace( "{name}" , function () { return user.display_name; } );
          if ( window.confirm( question ) === false ) return;
          try {
            await Api.resetTwoFactor( user.id );
            await App.refreshUsers();
          } catch ( error ) { App.showError( error.message ); }
        } },
      } );

      // View links and mirrors for this account, as cards under the table.
      // Only a person's account has either: an owner seat and a service
      // account have no view links, and mirrors leave out the owner too.
      const person = user.kind === "person";
      const seesLinks = person && ( user.id === App.currentUser.id || App.mayManage( user ) );
      const viewLinksButton = !seesLinks ? null : Dom.el( "button" , {
        class: "secondary small",
        text: I18n.get( "admin.view_links_button" ),
        attrs: { type: "button" },
        on: { click: function () { ViewLinks.showFor( user ); } },
      } );
      const mirrorsButton = !( person && !user.owner && App.mayManage( user ) ) ? null : Dom.el( "button" , {
        class: "secondary small",
        text: I18n.get( "admin.mirrors_button" ),
        attrs: { type: "button" },
        on: { click: function () { Mirrors.showFor( user ); } },
      } );

      const toggleButton = !App.mayManage( user ) ? null : Dom.el( "button" , {
        class: "secondary small",
        text: I18n.get( user.disabled ? "admin.enable_button" : "admin.disable_button" ),
        on: { click: async function () {
          try {
            await Api.setDisabled( user.id , !user.disabled );
            await App.refreshUsers();
          } catch ( error ) { App.showError( error.message ); }
        } },
      } );

      // Built with createElement + textContent, never an HTML string: a
      // display name is user-controlled input.
      body.appendChild( Dom.el( "tr" , { children: [
        Dom.el( "td" , { text: user.display_name } ),
        Dom.el( "td" , { text: user.role } ),
        Dom.el( "td" , { text: I18n.get( statusKey )
          + ( user.kind === "service" ? " · " + I18n.get( "admin.service_badge" ) : "" )
          + ( user.two_factor ? " · " + I18n.get( "admin.two_factor_badge" ) : "" ) } ),
        Dom.el( "td" , { children: [
          Dom.el( "div" , { class: "row-actions" , children: [ reissueButton , viewLinksButton , mirrorsButton , resetButton , toggleButton ].filter( Boolean ) } ),
        ] } ),
      ] } ) );
    } );
  },

  showError( message ) {
    const banner = Dom.get( "error-banner" );
    Dom.text( banner , message || I18n.get( "errors.generic" ) );
    Dom.flash( banner , 5000 );
  },
};

document.addEventListener( "DOMContentLoaded" , function () {
  Shell.boot( "/account.html" , function () { return App.init(); } );
} );
