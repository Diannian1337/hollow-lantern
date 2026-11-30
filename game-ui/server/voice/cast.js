// Each character's voice: a Kokoro voice (voices/<id>.bin; a* American, b* British, f female, m male),
// how fast it talks (Kokoro's own speed), and `pitch`: the clip is played that much faster or slower
// (the WAV is labeled with a different sample rate), which also raises or lowers the voice. The talking
// speed you hear is speed x pitch. Keys are the seat ids (lab/prompts/characters.json); 'ship' is the
// ship's AI in the opening. A seat missing here (the player) is not voiced.
export const CAST = {
  vesper: { voice: 'af_heart', speed: 0.93, pitch: 1.0 },   // calm navigator, flat, short sentences
  iggy: { voice: 'am_puck', speed: 1.05, pitch: 1.0 },      // warm, talkative mechanic
  morrow: { voice: 'bf_emma', speed: 1.0, pitch: 1.0 },     // polite, rational pharmacist
  cass: { voice: 'af_sky', speed: 0.88, pitch: 1.15 },      // the stowaway kid
  laszlo: { voice: 'bm_george', speed: 1.0, pitch: 0.94 },  // commanding captain
  rue: { voice: 'af_nicole', speed: 0.9, pitch: 1.0 },      // soft, slow botanist
  bram: { voice: 'am_fenrir', speed: 1.05, pitch: 0.93 },   // gruff security chief
  juno: { voice: 'af_bella', speed: 1.12, pitch: 1.0 },     // fast-talking radio operator
  otto: { voice: 'am_michael', speed: 1.06, pitch: 1.04 },  // cheerful, anxious cook
  sable: { voice: 'af_aoede', speed: 0.95, pitch: 1.0 },    // dramatic lounge singer
  nell: { voice: 'bf_isabella', speed: 0.95, pitch: 1.03 }, // shy, precise archivist
  fen: { voice: 'bm_daniel', speed: 0.92, pitch: 1.0 },     // serene chaplain
  kit: { voice: 'am_liam', speed: 1.08, pitch: 1.03 },      // hot-headed deckhand
  dov: { voice: 'bm_fable', speed: 1.0, pitch: 1.0 },       // showman magician
  zara: { voice: 'af_sarah', speed: 1.05, pitch: 0.97 },    // sharp, businesslike purser
  ship: { voice: 'af_nova', speed: 0.95, pitch: 0.94 },     // the ship's AI (opening)
};

export const voiceOf = (who) => (Object.hasOwn(CAST, who) ? CAST[who] : null);
