export const state = {
  suppressFollowup: false,
  isSpeaking: false,
  isListening: false,
  inDialog: false,
  autopilotActive: false,
};

export function setSuppressFollowup(value) {
  state.suppressFollowup = value;
}

export function reset() {
  state.suppressFollowup = false;
  state.isSpeaking = false;
  state.isListening = false;
  state.inDialog = false;
  state.autopilotActive = false;
}
