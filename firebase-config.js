"use strict";

/*
  StudyArena Firebase setup

  Live rooms are connected to Cipher's Firebase project "Study Arena".

  Security note: a Firebase web config is public by design and is safe to
  commit to GitHub. It identifies the Firebase project, it is not a password.
  Realtime Database rules are the real protection. See README.md for the
  demo rules and the warning to tighten them after the hackathon.
*/
window.STUDYARENA_FIREBASE_CONFIG = {
  apiKey: "AIzaSyDOR-bXWi1JiS1H9xAUvz-CaRNiGx6VndU",
  authDomain: "study-arena-90a13.firebaseapp.com",
  databaseURL: "https://study-arena-90a13-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "study-arena-90a13",
  appId: "1:353606980785:web:fb9568f311cf356cb1be90"
};
