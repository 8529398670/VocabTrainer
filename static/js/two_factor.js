// Two-factor sign-in: the step that asks for a code during any sign-in, and
// the card on the Account screen where a person turns it on or off. The
// server decides when a code is needed; a sign-in call answers
// { two_factor: true, challenge } instead of signing in, and that is the only
// signal this file acts on.
//
// The template's two_factor.js, fitted to this app's pages: the step is a
// card of its own on every page that signs anyone in (index.html for a login
// link, account.html and owner.html for the owner's hand-offs between the
// Instances screen and an instance), and errors are worded into a notice
// under the form rather than the template's Bootstrap field errors.
const TwoFactor = {
  challenge: "",
  bound: false,
  me: null,

  // --- during sign-in -------------------------------------------------------

  // Everything a page might be showing gives way to the step. Elements a
  // page does not have are skipped by Dom.show.
  ask( challenge ) {
    this.challenge = challenge;
    [ "signed-out" , "login-confirm" , "signed-in" , "instances-panel" , "tabbar" ].forEach( function ( id ) {
      Dom.show( Dom.get( id ) , false );
    } );
    Dom.show( Dom.get( "main" ) , true );
    Dom.show( Dom.get( "two-factor-step" ) , true );
    if ( !this.bound ) {
      this.bound = true;
      Dom.onSubmit( Dom.get( "two-factor-step-form" ) , this.onCode.bind( this ) );
    }
    Dom.get( "two-factor-step-code" ).focus();
  },

  async onCode( event ) {
    event.preventDefault();
    const input = Dom.get( "two-factor-step-code" );
    const problem = Dom.get( "two-factor-step-error" );
    Dom.show( problem , false );
    try {
      await Api.finishSignIn( this.challenge , input.value.trim() );
      // replace, not assign: a login link should not stay in the back button.
      window.location.replace( "/" );
    } catch ( error ) {
      Dom.text( problem , Dom.worded( error ) );
      Dom.show( problem , true );
      // The challenge is spent or out of time: no code will help now, so
      // the form goes and the notice says to start again.
      if ( error.message === "challenge_invalid" ) {
        Dom.show( Dom.get( "two-factor-step-form" ) , false );
        return;
      }
      input.value = "";
      input.focus();
    }
  },

  // --- the card on Account --------------------------------------------------

  // A person signed in by session gets the card while auth.two_factor is on.
  // The owner's seat in an instance has no two-factor of its own (it signs
  // in through the Instances screen), so it gets a note pointing there.
  init( me ) {
    this.me = me;
    const seat = me.kind === "owner";
    if ( !me.two_factor_enabled || me.auth !== "session" ) return;
    if ( seat ) {
      Dom.show( Dom.get( "two-factor-seat-panel" ) , true );
      return;
    }
    Dom.show( Dom.get( "two-factor-panel" ) , true );
    Dom.onPress( Dom.get( "two-factor-start-button" ) , this.onStart.bind( this ) );
    Dom.onSubmit( Dom.get( "two-factor-confirm-form" ) , this.onConfirm.bind( this ) );
    Dom.onSubmit( Dom.get( "two-factor-disable-form" ) , this.onDisable.bind( this ) );
    Dom.get( "two-factor-secret-copy" ).addEventListener( "click" , function () {
      App.copyFrom( "two-factor-secret" , "two-factor-secret-copied" );
    } );
    Dom.get( "two-factor-recovery-copy" ).addEventListener( "click" , function () {
      App.copyFrom( "two-factor-recovery-codes" , "two-factor-recovery-copied" );
    } );
    Dom.get( "two-factor-recovery-download" ).addEventListener( "click" , function () {
      Dom.download( I18n.get( "two_factor.recovery_filename" ) , Dom.get( "two-factor-recovery-codes" ).textContent + "\n" );
    } );
    Dom.get( "two-factor-recovery-done" ).addEventListener( "click" , () => {
      // Shown once: gone from the page as well as from the server.
      Dom.text( Dom.get( "two-factor-recovery-codes" ) , "" );
      this.show( "status" );
    } );
    this.show( "status" );
  },

  // One of status, setup or recovery.
  show( step ) {
    const on = this.me.two_factor === true;
    const status = Dom.get( "two-factor-status" );
    Dom.text( status , I18n.get( on ? "two_factor.status_on" : "two_factor.status_off" ) );
    status.className = on ? "badge badge-new" : "badge";
    Dom.show( Dom.get( "two-factor-error" ) , false );
    Dom.show( Dom.get( "two-factor-start-button" ) , step === "status" && !on );
    Dom.show( Dom.get( "two-factor-disable-form" ) , step === "status" && on );
    Dom.show( Dom.get( "two-factor-setup" ) , step === "setup" );
    Dom.show( Dom.get( "two-factor-recovery" ) , step === "recovery" );
  },

  problem( error , inputId ) {
    const box = Dom.get( "two-factor-error" );
    Dom.text( box , Dom.worded( error ) );
    Dom.show( box , true );
    const input = inputId ? Dom.get( inputId ) : null;
    if ( input ) {
      input.value = "";
      input.focus();
    }
  },

  async onStart() {
    try {
      const started = await Api.startTwoFactor();
      Dom.text( Dom.get( "two-factor-secret" ) , started.secret );
      Qr.draw( Dom.get( "two-factor-qr" ) , this.otpauthUri( started.secret ) );
      Dom.get( "two-factor-code" ).value = "";
      this.show( "setup" );
      Dom.get( "two-factor-code" ).focus();
    } catch ( error ) {
      this.problem( error );
    }
  },

  // What the app reads from the QR code. Built here rather than on the
  // server, because the app's name is in language.yaml.
  otpauthUri( secret ) {
    const issuer = I18n.get( "app.title" );
    const account = this.me.username || this.me.display_name;
    const label = encodeURIComponent( issuer ) + ":" + encodeURIComponent( account );
    return "otpauth://totp/" + label + "?secret=" + secret + "&issuer=" + encodeURIComponent( issuer )
      + "&algorithm=SHA1&digits=6&period=30";
  },

  async onConfirm( event ) {
    event.preventDefault();
    try {
      const confirmed = await Api.confirmTwoFactor( Dom.get( "two-factor-code" ).value.trim() );
      this.me.two_factor = true;
      Dom.text( Dom.get( "two-factor-recovery-codes" ) , confirmed.recovery_codes.join( "\n" ) );
      Dom.text( Dom.get( "two-factor-secret" ) , "" );
      this.show( "recovery" );
    } catch ( error ) {
      this.problem( error , "two-factor-code" );
    }
  },

  async onDisable( event ) {
    event.preventDefault();
    const input = Dom.get( "two-factor-disable-code" );
    try {
      await Api.disableTwoFactor( input.value.trim() );
      this.me.two_factor = false;
      input.value = "";
      this.show( "status" );
      Dom.flash( Dom.get( "two-factor-saved" ) );
    } catch ( error ) {
      this.problem( error , "two-factor-disable-code" );
    }
  },
};
