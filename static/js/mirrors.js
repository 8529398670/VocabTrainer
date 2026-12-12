// Mirrors (admin only): one account's data kept copied into another's. A card
// under the Users table, from a row's Mirrors button, lists the mirrors that
// account is on, with Sync now and Delete on each and a form to add one.
// app.js calls Mirrors.init() once an admin's account screen is shown; the
// server checks the role again on every call.
const Mirrors = {
  // Whose mirrors are open under the Users table.
  shownFor: null,
  // Display names by account id, from the user list the form offers.
  names: {},
  // The accounts a mirror may join: people, not the owner (the server
  // refuses the rest with a 409).
  mirrorable: {},

  init() {
    Dom.get( "user-mirrors-close" ).addEventListener( "click" , () => this.closeFor() );
    Dom.get( "user-view-links-close" ).addEventListener( "click" , () => ViewLinks.closeFor() );
  },

  async showFor( user ) {
    if ( !this.shownFor || this.shownFor.id !== user.id ) Dom.clear( Dom.get( "user-mirrors-body" ) );
    this.shownFor = user;
    Dom.text( Dom.get( "user-mirrors-heading" ) , I18n.format( "mirrors.heading" , { name: user.display_name } ) );
    Dom.show( Dom.get( "user-mirrors" ) , true );
    await this.draw( user );
    Dom.get( "user-mirrors" ).scrollIntoView( { block: "nearest" } );
  },

  closeFor() {
    this.shownFor = null;
    Dom.clear( Dom.get( "user-mirrors-body" ) );
    Dom.show( Dom.get( "user-mirrors" ) , false );
  },

  // Every account, for the "other account" picker.
  async accounts() {
    const users = await Api.listUsers();
    users.forEach( ( user ) => {
      this.names[ user.id ] = user.display_name;
      this.mirrorable[ user.id ] = user.kind === "person" && !user.owner;
    } );
  },

  nameOf( id ) {
    return this.names[ id ] || I18n.format( "mirrors.unknown_account" , { id: id } );
  },

  async draw( user ) {
    const mount = Dom.get( "user-mirrors-body" );
    let mirrors = [];
    try {
      await this.accounts();
      mirrors = ( await Api.mirrors( user.id ) ).mirrors || [];
    } catch ( error ) {
      App.showError( error.message );
      return;
    }
    const list = mirrors.length === 0
      ? Dom.el( "p" , { class: "muted" , text: I18n.get( "mirrors.empty" ) } )
      : Dom.el( "div" , { children: mirrors.map( ( mirror ) => this.item( user , mirror ) ) } );
    mount.replaceChildren( Dom.el( "p" , { class: "muted" , text: I18n.get( "mirrors.description" ) } ) , list , this.form( user ) );
  },

  direction( user , mirror ) {
    const outgoing = mirror.from_user_id === user.id;
    const other = this.nameOf( outgoing ? mirror.to_user_id : mirror.from_user_id );
    return I18n.format( outgoing ? "mirrors.direction_to" : "mirrors.direction_from" , { name: user.display_name , other: other } );
  },

  // One mirror: direction and badges, when it last synced, what that copied,
  // what it leaves out, and its buttons.
  item( user , mirror ) {
    const title = this.direction( user , mirror )
      + ( mirror.two_way ? " · " + I18n.get( "mirrors.two_way_badge" ) : "" )
      + " · " + I18n.get( "mirrors.clash_" + mirror.on_name_clash );
    const body = [ Dom.el( "strong" , { text: title } ) ];
    const line = function ( text , muted ) {
      body.push( Dom.el( "div" , { class: muted ? "muted" : "" , text: text } ) );
    };
    line( mirror.last_sync_at
      ? I18n.format( "mirrors.last_sync" , { time: new Date( mirror.last_sync_at ).toLocaleString() } )
      : I18n.get( "mirrors.never_synced" ) , true );
    ( mirror.last_report || [] ).forEach( ( part ) => {
      line( I18n.format( "mirrors.report_line" , {
        name: part.name , copied: part.copied , updated: part.updated,
        deleted: part.deleted , conflicts: part.conflicts , skipped: part.skipped,
      } ) , false );
    } );
    const left = mirror.not_mirrored || [];
    if ( left.length > 0 ) {
      line( I18n.get( "mirrors.not_mirrored_heading" ) , true );
      left.forEach( ( part ) => line( I18n.format( "mirrors.not_mirrored_line" , { name: part.name , reason: part.reason } ) , true ) );
    }
    if ( mirror.last_error ) line( I18n.format( "mirrors.error_label" , { error: mirror.last_error } ) , false );

    const sync = Dom.el( "button" , {
      class: "secondary small",
      text: I18n.get( "mirrors.sync_button" ),
      attrs: { type: "button" },
      on: { click: async () => {
        try {
          await Api.syncMirror( mirror.id );
        } catch ( error ) { App.showError( error.message ); }
        await this.draw( user );
      } },
    } );
    const remove = Dom.el( "button" , {
      class: "secondary small",
      text: I18n.get( "mirrors.delete_button" ),
      attrs: { type: "button" },
      on: { click: () => this.onDelete( user , mirror ) },
    } );
    return Dom.el( "div" , { class: "mirror-item" , children: [
      Dom.el( "div" , { children: body } ),
      Dom.el( "div" , { class: "row-actions" , children: [ sync , remove ] } ),
    ] } );
  },

  // Deleting asks whether to take the copies the mirror made away too.
  async onDelete( user , mirror ) {
    if ( window.confirm( I18n.get( "mirrors.delete_heading" ) + "?" ) === false ) return;
    const removeCopies = window.confirm( I18n.get( "mirrors.remove_copies_label" ) + "?\n\n" + I18n.get( "mirrors.delete_help" ) );
    try {
      const result = await Api.deleteMirror( mirror.id , removeCopies );
      const removed = result.removed || 0;
      Dom.flash( Dom.get( "mirror-note" ) , 4000 );
      Dom.text( Dom.get( "mirror-note" ) , removed > 0
        ? I18n.format( "mirrors.deleted_removed_toast" , { count: removed } )
        : I18n.get( "mirrors.deleted_toast" ) );
    } catch ( error ) { App.showError( error.message ); }
    await this.draw( user );
  },

  // The form that adds a mirror between this account and another.
  form( user ) {
    const select = function ( id , options ) {
      const node = Dom.el( "select" , { attrs: { id: id } } );
      options.forEach( ( option ) => node.appendChild( Dom.el( "option" , { text: option.label , attrs: { value: option.value } } ) ) );
      return node;
    };
    const field = function ( input , label ) {
      return Dom.el( "div" , { class: "field" , children: [ Dom.el( "label" , { text: label , attrs: { for: input.id } } ) , input ] } );
    };
    const others = Object.keys( this.names )
      .filter( ( id ) => Number( id ) !== user.id && this.mirrorable[ id ] )
      .map( ( id ) => ( { value: id , label: this.names[ id ] } ) );
    const other = select( "mirror-other" , others );
    const direction = select( "mirror-direction" , [
      { value: "to" , label: I18n.get( "mirrors.direction_to_option" ) },
      { value: "from" , label: I18n.get( "mirrors.direction_from_option" ) },
    ] );
    const twoWay = Dom.el( "input" , { class: "switch" , attrs: { id: "mirror-two-way" , type: "checkbox" } } );
    const clash = select( "mirror-clash" , [
      { value: "suffix" , label: I18n.get( "mirrors.clash_suffix_option" ) },
      { value: "skip" , label: I18n.get( "mirrors.clash_skip_option" ) },
    ] );
    const form = Dom.el( "form" , { attrs: { autocomplete: "off" } , children: [
      Dom.el( "h3" , { text: I18n.get( "mirrors.create_heading" ) } ),
      field( other , I18n.get( "mirrors.other_label" ) ),
      field( direction , I18n.get( "mirrors.direction_label" ) ),
      Dom.el( "div" , { class: "setting-row" , children: [ Dom.el( "label" , { text: I18n.get( "mirrors.two_way_label" ) , attrs: { for: "mirror-two-way" } } ) , twoWay ] } ),
      field( clash , I18n.get( "mirrors.clash_label" ) ),
      Dom.el( "button" , { text: I18n.get( "mirrors.create_submit" ) , attrs: { type: "submit" } } ),
    ] } );
    form.addEventListener( "submit", async ( event ) => {
      event.preventDefault();
      if ( other.value === "" ) return;
      const chosen = Number( other.value );
      const from = direction.value === "to" ? user.id : chosen;
      const to = direction.value === "to" ? chosen : user.id;
      try {
        await Api.createMirror( from , to , twoWay.checked , clash.value );
        Dom.text( Dom.get( "mirror-note" ) , I18n.get( "mirrors.created_toast" ) );
        Dom.flash( Dom.get( "mirror-note" ) , 4000 );
      } catch ( error ) { App.showError( error.message ); }
      await this.draw( user );
    } );
    return form;
  },
};
