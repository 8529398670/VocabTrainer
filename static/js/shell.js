// Shared page chrome: boot sequence, the tab bar, and the signed-in check.
//
// Every screen calls Shell.boot() with its own init function. That keeps the
// order of the three things each page needs -- text, identity, theme --
// in one place rather than repeated (and eventually diverging) five times.
const Shell = {
  user: null,
  settings: null,
  // True for a viewer, and for someone looking through a view link: nothing
  // that writes is offered (markViewOnly).
  viewOnly: false,
  viewing: false,

  // The tab bar. Defined once here rather than copied into five HTML files,
  // so adding a screen is a one-line change. Labels come from language.yaml
  // like every other string; the icons are text, not an icon font, because a
  // font would be a dependency and the CSP would have to allow it.
  tabs: [
    { href: "/",             key: "nav.train",    icon: "◆" },
    { href: "/lists.html",   key: "nav.lists",    icon: "≡" },
    { href: "/stats.html",   key: "nav.stats",    icon: "◴" },
    { href: "/settings.html",key: "nav.settings", icon: "⚙" },
    { href: "/account.html", key: "nav.account",  icon: "○" },
  ],

  // The owner's control session holds no instance's data, so it has two
  // screens only: Instances (owner.html) and its own Account, where its API
  // keys, ProjectPortal card and two-factor sign-in live.
  controlTabs: [
    { href: "/owner/instances", key: "nav.instances", icon: "▦" },
    { href: "/account.html",    key: "nav.account",   icon: "○" },
  ],

  // Theme is applied before anything is fetched, from the copy kept in
  // localStorage. The authoritative value lives on the server with the rest
  // of the settings, but waiting for it would mean a light flash on every
  // page load for anyone using dark mode.
  applyStoredTheme() {
    let theme = "light";
    try {
      theme = window.localStorage.getItem( "theme" ) || "light";
    } catch ( storageError ) {
      theme = "light";
    }
    this.applyTheme( theme );
  },

  applyTheme( theme ) {
    const value = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute( "data-theme" , value );
    try {
      window.localStorage.setItem( "theme" , value );
    } catch ( storageError ) {
      // Private browsing, or storage disabled. The theme still applies for
      // this page load; only the head start on the next one is lost.
    }
  },

  renderTabs( currentPath , tabs ) {
    const bar = Dom.get( "tabbar" );
    if ( !bar ) return;
    Dom.clear( bar );
    ( tabs || this.tabs ).forEach( function ( tab ) {
      const link = Dom.el( "a" , {
        attrs: { href: tab.href },
        children: [
          Dom.el( "span" , { class: "tab-icon" , text: tab.icon } ),
          Dom.el( "span" , { attrs: { "data-i18n": tab.key } } ),
        ],
      } );
      if ( tab.href === currentPath ) link.setAttribute( "aria-current" , "page" );
      bar.appendChild( link );
    } );
  },

  // boot runs the same four steps on every page and then hands over.
  //
  // init is only called when someone is actually signed in, so no screen has
  // to begin by re-checking. Signed-out visitors get the shared explanation
  // and no tab bar.
  async boot( currentPath , init ) {
    this.applyStoredTheme();

    try {
      await I18n.load();
    } catch ( loadError ) {
      // Without language.yaml there is no text to show an error in, so the
      // page is left as it is rather than inventing an untranslated string.
      return;
    }

    let identity = { authenticated: false };
    try {
      identity = await Api.me();
    } catch ( meError ) {
      identity = { authenticated: false };
    }

    // A login link opens this page at /login/<credential>. Opening it signs
    // nobody in: link previews and mail scanners fetch links too, and would
    // spend it. The person confirms, and only that POST uses the link.
    if ( window.location.pathname.indexOf( "/login/" ) === 0 ) {
      this.showLoginConfirm( identity );
      return;
    }

    // A view link is /view/<credential>. Like a login link, opening it only
    // shows a page; the person confirms, and only that POST uses the link.
    if ( window.location.pathname.indexOf( "/view/" ) === 0 ) {
      this.showViewConfirm( identity );
      return;
    }

    // The owner's control session holds no instance's data, so none of the
    // trainer's screens can work in it: its screens are Instances
    // (owner.html, spec 14-instances.md) and Account.
    const inControl = !!( identity && identity.authenticated && identity.scope === "c" );
    if ( inControl && currentPath !== "/account.html" ) {
      window.location.replace( "/owner/instances" );
      return;
    }

    const signedIn = !!( identity && identity.authenticated );
    if ( signedIn ) {
      this.user = identity;
      this.markViewOnly( identity );
      this.renderTabs( currentPath , inControl ? this.controlTabs : this.tabs );
    }

    I18n.apply();
    Dom.show( Dom.get( "main" ) , true );
    Dom.show( Dom.get( "tabbar" ) , !!signedIn );
    Dom.show( Dom.get( "signed-out" ) , !signedIn );
    Dom.show( Dom.get( "signed-in" ) , !!signedIn );

    if ( !signedIn ) {
      // The login route redirects here with ?login=invalid rather than
      // explaining what was wrong with the link -- see routes/auth.go.
      const params = new URLSearchParams( window.location.search );
      if ( params.get( "login" ) === "invalid" && I18n.get( "signed_out.invalid_link" ) !== "" ) {
        Dom.show( Dom.get( "invalid-link" ) , true );
      }
      return;
    }

    const who = Dom.get( "who-am-i" );
    if ( who ) Dom.text( who , this.user.display_name );

    try {
      await init();
    } catch ( initError ) {
      this.showError( initError );
    }
  },

  // showLoginConfirm is the page a login link opens: one button that spends
  // the link. Someone already signed in is told that it switches accounts.
  showLoginConfirm( identity ) {
    const credential = window.location.pathname.slice( "/login/".length ).replace( /\/+$/ , "" );
    I18n.apply();
    Dom.show( Dom.get( "main" ) , true );
    Dom.show( Dom.get( "tabbar" ) , false );
    Dom.show( Dom.get( "signed-out" ) , false );
    Dom.show( Dom.get( "signed-in" ) , false );
    Dom.show( Dom.get( "login-confirm" ) , true );
    Dom.show( Dom.get( "login-switch" ) , !!( identity && identity.authenticated ) );
    const button = Dom.get( "login-confirm-button" );
    button.addEventListener( "click" , async function () {
      button.disabled = true;
      try {
        const result = await Api.redeemLogin( credential );
        // An account with two-factor on is not signed in yet: the link is
        // spent, and the code finishes it (two_factor.js).
        if ( result && result.two_factor ) {
          TwoFactor.ask( result.challenge );
          return;
        }
        window.location.replace( "/" );
      } catch ( error ) {
        // Every bad link gets the same answer from the server, on purpose;
        // the signed-out page says what to do about it.
        window.location.replace( error.status === 400 ? "/?login=invalid" : "/" );
      }
    } );
  },

  // What a view link opens: one button that spends the link. Someone already
  // signed in is told that opening the view signs them out of their own account.
  //
  // A link made with auto_open opens without the button: the page asks the
  // server first (auto), and a link without it answers 409, spending
  // nothing, so the button is shown after all. Someone signed in to their
  // own account here is always asked, so a link never signs them out of it
  // silently.
  async showViewConfirm( identity ) {
    const credential = window.location.pathname.slice( "/view/".length ).replace( /\/+$/ , "" );
    if ( !identity || !identity.authenticated || identity.viewing ) {
      try {
        await Api.openView( credential , true );
        window.location.replace( "/" );
        return;
      } catch ( error ) {
        if ( error.status === 400 ) {
          window.location.replace( "/?login=invalid" );
          return;
        }
        // 409: the link wants the button. Anything else (rate limited,
        // network) spent nothing either, so the button can try again.
      }
    }
    I18n.apply();
    Dom.show( Dom.get( "main" ) , true );
    Dom.show( Dom.get( "tabbar" ) , false );
    Dom.show( Dom.get( "signed-out" ) , false );
    Dom.show( Dom.get( "signed-in" ) , false );
    Dom.show( Dom.get( "view-confirm" ) , true );
    const warning = Dom.get( "view-switch-warning" );
    if ( identity && identity.authenticated && !identity.viewing && I18n.get( "view_confirm.switch_warning" ) !== "" ) {
      Dom.text( warning , I18n.format( "view_confirm.switch_warning" , { name: identity.display_name } ) );
      Dom.show( warning , true );
    }
    const button = Dom.get( "view-confirm-button" );
    button.addEventListener( "click" , async function () {
      button.disabled = true;
      try {
        await Api.openView( credential );
        // replace, not assign: the link should not stay in the back button.
        window.location.replace( "/" );
      } catch ( error ) {
        if ( error.status === 400 ) {
          window.location.replace( "/?login=invalid" );
          return;
        }
        // Anything else (rate limited, network) leaves the link unspent.
        button.disabled = false;
        Shell.showError( error );
      }
    } );
  },

  // A viewer, or someone looking through a view link, reads and changes
  // nothing. <html> is marked so style.css hides every [data-write] control
  // (and, while viewing, every [data-sign-in] card); the server refuses the
  // calls anyway (403 view_only). Screens that build controls in script ask
  // Shell.viewOnly before adding them, or give them data-write.
  markViewOnly( identity ) {
    this.viewing = Boolean( identity.viewing );
    this.viewOnly = this.viewing || identity.role === "viewer";
    document.documentElement.toggleAttribute( "data-view-only" , this.viewOnly );
    document.documentElement.toggleAttribute( "data-viewing" , this.viewing );
    // Only a link made with show_banner says whose account this is and
    // offers the way out; otherwise nothing says it is a view.
    if ( !this.viewing || !identity.viewing.show_banner ) return;

    const label = identity.viewing.label || "";
    const stop = Dom.el( "button" , {
      class: "secondary small",
      text: I18n.get( "app.viewing_stop_button" ),
      attrs: { type: "button" },
      on: { click: async function () {
        try {
          await Api.logout();
        } catch ( error ) { /* reloading lands on the signed-out page either way */ }
        window.location.replace( "/" );
      } },
    } );
    const banner = Dom.el( "p" , { class: "notice notice-link" , attrs: { role: "status" , id: "viewing-banner" } , children: [
      Dom.el( "span" , { text: I18n.format( "app.viewing_body" , { name: identity.display_name } ) + ( label ? " · " + I18n.format( "app.viewing_label" , { label: label } ) : "" ) + " " } ),
      stop,
    ] } );
    const main = Dom.get( "main" );
    main.insertBefore( banner , main.firstChild );
  },

  // Settings are needed by more than one screen, so they are fetched once and
  // cached on the shell rather than by each caller.
  async loadSettings( force ) {
    if ( this.settings && !force ) return this.settings;
    const payload = await Api.getSettings();
    this.settings = payload.settings;
    this.applyTheme( this.settings.theme );
    return this.settings;
  },

  levelName( tier ) {
    return I18n.get( "levels.tier_" + tier ) || String( tier );
  },

  showError( error ) {
    const banner = Dom.get( "error-banner" );
    if ( !banner ) return;
    const message = error && error.message
      ? error.message
      : I18n.get( "errors.generic" );
    Dom.text( banner , message );
    Dom.show( banner , true );
    window.clearTimeout( banner._hideTimer );
    banner._hideTimer = window.setTimeout( function () { banner.hidden = true; } , 5000 );
  },

  // A short buzz on a decisive action, when the setting allows it and the
  // device has the hardware. Wrapped because desktop Safari throws rather
  // than ignoring it.
  buzz( milliseconds ) {
    if ( !this.settings || !this.settings.haptics ) return;
    try {
      if ( navigator.vibrate ) navigator.vibrate( milliseconds || 12 );
    } catch ( vibrateError ) {
      // No haptics here. Not worth reporting.
    }
  },
};
