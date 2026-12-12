// View links: an account shown read-only to whoever holds the link, with no
// sign-in. Two cards share this file: "View links" on the Account screen (the
// person's own links) and the same card under the Users table, from a row's
// View links button, for an admin looking at another account. Both are drawn
// into a mount element by draw(); only the Api calls differ. app.js calls
// ViewLinks.init( me ) once it knows who is signed in.
//
// The link itself is shown once, when it is made, as a login link is: the
// server keeps only a hash. The server checks every limit again.
const ViewLinks = {
  // Whose links an admin has open under the Users table.
  shownFor: null,
  // Minutes; "" is the server's default (7 days), 0 never.
  EXPIRES: [
    [ "" , "expires_default" ],
    [ "60" , "expires_1h" ],
    [ "1440" , "expires_1d" ],
    [ "43200" , "expires_30d" ],
    [ "0" , "expires_never" ],
  ],

  // The calls for your own links, and for another account's.
  own() {
    return {
      list: function () { return Api.viewLinks(); },
      create: function ( options ) { return Api.createViewLink( options ); },
      revoke: function ( linkId ) { return Api.revokeViewLink( linkId ); },
    };
  },

  forUser( user ) {
    return {
      list: function () { return Api.userViewLinks( user.id ); },
      create: function ( options ) { return Api.createUserViewLink( user.id , options ); },
      revoke: function ( linkId ) { return Api.revokeUserViewLink( user.id , linkId ); },
    };
  },

  async init( me ) {
    // Someone looking through a view link, a viewer, or the owner's seat in
    // an instance (which has no links of its own) makes none.
    if ( me.viewing || me.role === "viewer" || me.kind === "owner" ) return;
    Dom.show( Dom.get( "view-links-card" ) , true );
    await this.draw( Dom.get( "view-links-body" ) , this.own() , null );
  },

  // An admin's card for one account, under the Users table.
  async showFor( user ) {
    if ( !this.shownFor || this.shownFor.id !== user.id ) Dom.clear( Dom.get( "user-view-links-body" ) );
    this.shownFor = user;
    Dom.text( Dom.get( "user-view-links-heading" ) , I18n.format( "view_links.user_heading" , { name: user.display_name } ) );
    Dom.show( Dom.get( "user-view-links" ) , true );
    await this.draw( Dom.get( "user-view-links-body" ) , this.forUser( user ) , user );
    Dom.get( "user-view-links" ).scrollIntoView( { block: "nearest" } );
  },

  closeFor() {
    this.shownFor = null;
    Dom.clear( Dom.get( "user-view-links-body" ) );
    Dom.show( Dom.get( "user-view-links" ) , false );
  },

  // The request body for what the form answered. Defaults are left out, so
  // the server's apply.
  body( values ) {
    const body = {};
    if ( values.label ) body.label = values.label;
    if ( values.uses ) body.max_uses = values.uses;
    if ( values.expires !== "" ) body.expires_in_minutes = Number( values.expires );
    if ( values.show_banner ) body.show_banner = true;
    if ( values.auto_open ) body.auto_open = true;
    return body;
  },

  expiry( link ) {
    if ( !link.expires_at ) return I18n.get( "view_links.never_expires" );
    return new Date( link.expires_at ).toLocaleString( undefined , { dateStyle: "medium" , timeStyle: "short" } );
  },

  uses( link ) {
    const key = link.max_uses > 0 ? "view_links.uses_of" : "view_links.uses_no_limit";
    return I18n.format( key , { used: link.uses , max: link.max_uses } );
  },

  // Short notes after the label for the link's two choices.
  options( link ) {
    const notes = [];
    if ( link.show_banner ) notes.push( "view_links.option_banner" );
    if ( link.auto_open ) notes.push( "view_links.option_auto_open" );
    return notes.map( ( key ) => Dom.el( "span" , { class: "muted" , text: " · " + I18n.get( key ) } ) );
  },

  status( link ) {
    if ( link.live ) return I18n.get( "view_links.status_live" );
    if ( link.revoked_at ) return I18n.get( "view_links.status_revoked" );
    return I18n.get( "view_links.status_ended" );
  },

  // The small form that makes a link: label, number of uses, expiry, and
  // whether it shows a banner and opens without a click.
  form( onMake ) {
    const label = Dom.el( "input" , { attrs: { id: "view-link-label" , name: "label" , maxlength: "80" , autocomplete: "off" } } );
    const uses = Dom.el( "input" , { attrs: { id: "view-link-uses" , name: "uses" , type: "number" , min: "1" , max: "1000" , inputmode: "numeric" } } );
    const expires = Dom.el( "select" , { attrs: { id: "view-link-expires" , name: "expires" } } );
    this.EXPIRES.forEach( function ( entry ) {
      expires.appendChild( Dom.el( "option" , { text: I18n.get( "view_links." + entry[ 1 ] ) , attrs: { value: entry[ 0 ] } } ) );
    } );
    const field = function ( input , key , help ) {
      return Dom.el( "div" , { class: "field" , children: [
        Dom.el( "label" , { text: I18n.get( "view_links." + key ) , attrs: { for: input.id } } ),
        input,
        Dom.el( "p" , { class: "muted" , text: I18n.get( "view_links." + help ) } ),
      ] } );
    };
    const showBanner = Dom.el( "input" , { attrs: { id: "view-link-show-banner" , name: "show_banner" , type: "checkbox" } } );
    const autoOpen = Dom.el( "input" , { attrs: { id: "view-link-auto-open" , name: "auto_open" , type: "checkbox" } } );
    const check = function ( input , key ) {
      return Dom.el( "div" , { class: "field" , children: [
        Dom.el( "label" , { class: "check-row" , children: [ input , Dom.el( "span" , { text: I18n.get( "view_links." + key + "_label" ) } ) ] } ),
        Dom.el( "p" , { class: "muted" , text: I18n.get( "view_links." + key + "_help" ) } ),
      ] } );
    };
    const form = Dom.el( "form" , { attrs: { autocomplete: "off" } , children: [
      field( label , "label_label" , "label_help" ),
      field( uses , "uses_label" , "uses_help" ),
      field( expires , "expires_label" , "expires_help" ),
      check( showBanner , "show_banner" ),
      check( autoOpen , "auto_open" ),
      Dom.el( "button" , { text: I18n.get( "view_links.make_submit" ) , attrs: { type: "submit" } } ),
    ] } );
    form.addEventListener( "submit" , function ( event ) {
      event.preventDefault();
      onMake( {
        label: label.value.trim(),
        uses: uses.value === "" ? 0 : Number( uses.value ),
        expires: expires.value,
        show_banner: showBanner.checked,
        auto_open: autoOpen.checked,
      } );
    } );
    return form;
  },

  // Fills mount with the link-making form, the box a made link shows in, and
  // the list. user is null for your own links.
  async draw( mount , calls , user ) {
    let links = [];
    try {
      links = ( await calls.list() ).links || [];
    } catch ( error ) {
      App.showError( error.message );
      return;
    }
    const self = this;
    // Where a link just made is shown, between the form and the list.
    const slot = Dom.el( "div" , { attrs: { "data-made-link": "" } } );
    const refresh = function () { return self.draw( mount , calls , user ); };
    const form = this.form( async function ( values ) {
      try {
        const made = await calls.create( self.body( values ) );
        await refresh();
        self.showMade( mount , made );
      } catch ( error ) { App.showError( error.message ); }
    } );
    const rows = links.map( function ( link ) {
      return self.row( link , async function () {
        await calls.revoke( link.id );
        await refresh();
      } );
    } );
    const table = Dom.el( "table" , { children: [
      Dom.el( "thead" , { children: [ Dom.el( "tr" , { children: [
        "table_label" , "table_uses" , "table_expires" , "table_status" , "table_last_used" , "table_actions",
      ].map( function ( key ) { return Dom.el( "th" , { text: I18n.get( "view_links." + key ) } ); } ) } ) ] } ),
      Dom.el( "tbody" , { children: rows } ),
    ] } );
    const list = links.length === 0
      ? Dom.el( "p" , { class: "muted" , text: I18n.get( "view_links.empty" ) } )
      : Dom.el( "div" , { class: "table-scroll" , children: [ table ] } );
    const children = [ form , slot , list ];
    if ( user === null ) children.unshift( Dom.el( "p" , { class: "muted" , text: I18n.get( "view_links.description" ) } ) );
    mount.replaceChildren( ...children );
  },

  // The link just made, with its full address and a copy button. Shown once.
  showMade( mount , made ) {
    const value = Dom.el( "code" , { text: window.location.origin + made.view_path } );
    const copied = Dom.el( "span" , { class: "muted" , text: I18n.get( "ui.copied" ) , attrs: { hidden: "" } } );
    const box = Dom.el( "div" , { class: "notice notice-link" , children: [
      Dom.el( "p" , { text: I18n.get( "view_links.link_notice" ) } ),
      value,
      Dom.el( "button" , { class: "secondary" , text: I18n.get( "view_links.copy_button" ) , attrs: { type: "button" } , on: { click: async function () {
        try {
          await navigator.clipboard.writeText( value.textContent );
          Dom.flash( copied );
        } catch ( error ) {
          // No clipboard on plain http: select the text instead.
          const range = document.createRange();
          range.selectNodeContents( value );
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange( range );
        }
      } } } ),
      copied,
    ] } );
    mount.querySelector( "[data-made-link]" ).replaceChildren( box );
  },

  row( link , revoke ) {
    const name = link.label || I18n.get( "view_links.no_label" );
    const revokeButton = !link.live ? null : Dom.el( "button" , {
      class: "secondary small",
      text: I18n.get( "view_links.revoke_button" ),
      attrs: { type: "button" },
      on: { click: async function () {
        if ( window.confirm( I18n.get( "view_links.revoke_confirm" ) ) === false ) return;
        try {
          await revoke();
        } catch ( error ) { App.showError( error.message ); }
      } },
    } );
    return Dom.el( "tr" , { children: [
      Dom.el( "td" , { children: [ Dom.el( "span" , { text: name } ) , ...this.options( link ) ] } ),
      Dom.el( "td" , { text: this.uses( link ) } ),
      Dom.el( "td" , { text: this.expiry( link ) } ),
      Dom.el( "td" , { text: this.status( link ) } ),
      Dom.el( "td" , { text: link.last_used_at ? new Date( link.last_used_at ).toLocaleString() : I18n.get( "view_links.never_used" ) } ),
      Dom.el( "td" , { children: revokeButton ? [ Dom.el( "div" , { class: "row-actions" , children: [ revokeButton ] } ) ] : [] } ),
    ] } );
  },
};
