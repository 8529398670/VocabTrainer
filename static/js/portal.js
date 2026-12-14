// The owner's ProjectPortal card, on the Account screen under API keys (portal
// contract v3). ProjectPortal works through a service account of its own,
// never the owner's key: Connect makes that account (when there is none by the
// name given) and one admin key for it that may make keys and never sign-in
// links (except the owner's own, when the owner switches on owner_sign_in),
// shown once. The status lists its live keys and when they expire, and
// Disconnect revokes them all, and with them everything they made.
//
// Only the owner has the card: the routes are the owner's (role=OWNER), and
// answer anyone else 404. app.js calls Portal.init( me ) once it knows who is
// signed in. Written with this app's own Dom helpers and plain markup
// (account.html), not the template's Bootstrap card. While auth.portal is off
// /api/me leaves service_accounts out of capabilities, and the card stays hidden.
const Portal = {
  me: null,

  async init( me ) {
    this.me = me;
    if ( me.api_keys_enabled === false || !me.is_owner ) return;
    if ( !( me.capabilities || [] ).includes( "service_accounts" ) ) return;
    Dom.show( Dom.get( "portal-card" ) , true );
    Dom.get( "portal-connect-form" ).addEventListener( "submit" , this.onConnect.bind( this ) );
    Dom.get( "copy-portal-key-button" ).addEventListener( "click" , function () {
      App.copyFrom( "portal-key-value" , "portal-key-copied" );
    } );
    Dom.get( "portal-disconnect-button" ).addEventListener( "click" , this.onDisconnect.bind( this ) );
    await this.refresh();
  },

  accounts: [],

  async refresh() {
    let page;
    try {
      page = await Api.request( "/api/owner/portal" );
    } catch ( error ) {
      App.showError( error.message );
      return;
    }
    this.accounts = page.accounts || [];
    const list = Dom.get( "portal-status" );
    Dom.clear( list );
    const keys = [];
    for ( const account of this.accounts ) {
      for ( const key of account.keys || [] ) keys.push( { account: account , key: key } );
    }
    if ( keys.length === 0 ) {
      list.appendChild( Dom.el( "li" , { class: "muted" , text: I18n.get( "portal.none" ) } ) );
    }
    for ( const { account , key } of keys ) {
      const when = key.expires_at
        ? I18n.get( "portal.expires" ).replace( "{date}" , () => new Date( key.expires_at ).toLocaleDateString() )
        : I18n.get( "portal.never_expires" );
      // textContent throughout: account and key names are user input.
      list.appendChild( Dom.el( "li" , { text: account.display_name + " · " + key.name + " · " + when } ) );
    }
    // Each connected account's "Sign me in from ProjectPortal" (owner_sign_in).
    for ( const account of this.accounts ) {
      if ( ( account.keys || [] ).length === 0 ) continue;
      const id = "portal-owner-sign-in-" + account.id;
      const toggle = Dom.el( "input" , { class: "switch" , attrs: { id: id , type: "checkbox" } } );
      toggle.checked = account.signs_in_owner === true;
      toggle.addEventListener( "change" , () => this.onOwnerSignIn( account , toggle ) );
      list.appendChild( Dom.el( "li" , { children: [
        Dom.el( "label" , { attrs: { for: id } , text: I18n.get( "portal.owner_sign_in_label" ) + " (" + account.display_name + ")" } ),
        toggle,
      ] } ) );
    }
    Dom.show( Dom.get( "portal-disconnect-button" ) , keys.length > 0 );
  },

  async onConnect( event ) {
    event.preventDefault();
    const name = Dom.get( "portal-name" ).value.trim() || "ProjectPortal";
    const days = Number( Dom.get( "portal-days" ).value );
    try {
      const ownerSignIn = Dom.get( "portal-owner-sign-in" ).checked;
      const created = await Api.post( "/api/owner/portal/connect" , { name: name , days: days , owner_sign_in: ownerSignIn } );
      Dom.text( Dom.get( "portal-key-value" ) , created.credential );
      Dom.show( Dom.get( "portal-key-box" ) , true );
      await this.refresh();
    } catch ( error ) {
      App.showError( error.message );
    }
  },

  async onOwnerSignIn( account , toggle ) {
    const on = toggle.checked;
    try {
      await Api.post( "/api/owner/portal/owner-sign-in" , { user_id: account.id , on: on } );
      const saved = Dom.get( "portal-owner-sign-in-saved" );
      Dom.text( saved , I18n.get( on ? "portal.owner_sign_in_on" : "portal.owner_sign_in_off" ) );
      Dom.flash( saved );
    } catch ( error ) {
      toggle.checked = !on;
      App.showError( error.message );
    }
  },

  async onDisconnect() {
    const question = I18n.get( "portal.disconnect_confirm" );
    if ( question !== "" && window.confirm( question ) === false ) return;
    try {
      for ( const account of this.accounts ) {
        await Api.post( "/api/owner/portal/disconnect" , { user_id: account.id } );
      }
      Dom.show( Dom.get( "portal-key-box" ) , false );
      await this.refresh();
    } catch ( error ) {
      App.showError( error.message );
    }
  },
};
