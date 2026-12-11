// The owner's Instances screen (owner.html, at /owner/instances). The
// trainer's own pages go through Shell.boot; this one is the template's
// Instances screen (instances.js), so it boots on its own and supplies the
// few things instances.js expects from the template's app.js and pager.js:
// App.showError and Pager.empty / Pager.label.
//
// Only the owner's control session uses it. The server answers everyone
// else's /api/owner/instances with a 404, so anyone else is sent home.
const App = {
  showError( message ) {
    const banner = Dom.get( "error-banner" );
    Dom.text( banner , message || I18n.get( "errors.generic" ) );
    Dom.show( banner , true );
    window.clearTimeout( banner._hideTimer );
    banner._hideTimer = window.setTimeout( function () { banner.hidden = true; } , 8000 );
  },
};

const Pager = {
  // A table with no rows says so, in a row of its own.
  empty( table ) {
    const text = I18n.get( table.getAttribute( "data-empty" ) || "" );
    if ( text === "" ) return;
    table.querySelector( "tbody" ).appendChild( Dom.el( "tr" , { children: [
      Dom.el( "td" , {
        class: "text-body-secondary",
        text: text,
        attrs: { colspan: String( table.querySelectorAll( "thead th:not([hidden])" ).length ) },
      } ),
    ] } ) );
  },

  // Each cell carries its column's name, for a narrow screen.
  label( id ) {
    const element = Dom.get( id );
    const names = Array.from( element.querySelectorAll( "thead th:not([hidden])" ) ).map( ( header ) => header.textContent.trim() );
    Array.from( element.querySelector( "tbody" ).rows ).forEach( ( row ) => {
      if ( row.cells.length !== names.length ) return;
      Array.from( row.cells ).forEach( ( cell , index ) => cell.setAttribute( "data-label" , names[ index ] ) );
    } );
  },
};

document.addEventListener( "DOMContentLoaded" , async function () {
  try {
    await I18n.load();
  } catch ( loadError ) {
    return;
  }
  let me = { authenticated: false };
  try {
    me = await Api.me();
  } catch ( meError ) {
    me = { authenticated: false };
  }
  const signedIn = Boolean( me && me.authenticated );
  if ( signedIn && !( me.is_owner && me.scope === "c" ) ) {
    window.location.replace( "/" );
    return;
  }

  I18n.apply();
  Dom.show( Dom.get( "main" ) , true );
  Dom.show( Dom.get( "signed-out" ) , !signedIn );
  if ( !signedIn ) return;

  Dom.text( Dom.get( "who-am-i" ) , me.display_name );
  // Account: the control session's API keys, ProjectPortal and two-factor.
  Dom.show( Dom.get( "account-link" ) , true );
  const logout = Dom.get( "logout-button" );
  Dom.show( logout , true );
  logout.addEventListener( "click" , async function () {
    try {
      await Api.logout();
    } catch ( error ) {
      // Signed out or not, the page starts again from the sign-in state.
    }
    window.location.replace( "/" );
  } );

  try {
    await Instances.init( me );
  } catch ( error ) {
    App.showError( error.message );
  }
} );
