# Known limitations

Updated 13 December 2026. Earlier versions of this list are in the Git history.

## Simulated

- All sensor readings and analytics. The app labels them as simulated.
- Maintenance history, spare parts and procedures. They are sample data, not manufacturer documents.
- The worker's position, which is the position of the camera.

## Not proven

| Area | State |
|---|---|
| A person at a real microphone | The owner reports a spoken test on 13 December, and the log confirms voice input. The kind of microphone was not recorded, and accuracy was not measured |
| Hindi and Kannada speech | Not tested. The language menu says "validation pending" |
| Interface translations | Not reviewed by native speakers |
| Noise and accents | Not measured |
| The Google agent after the 13 December update | One voice run on the public site used real Gemini Live, but backend rules prepared the proposal. The agent itself has not been seen on this version |
| Search by meaning with real embeddings | No quality score. The measured results are for keyword search |
| Screen readers | Not tested with a person. Automated checks and keyboard tests only |
| Phones | Pages adapt, but the 3D world is designed for a laptop |

## Known gaps

**Voice and agent**

- A full agent run on Google Agent Runtime took 33, 81 and 91 seconds in the three recorded public runs. That is too few for an average or a percentile. Offline rules and overview questions answer in well under a second.
- For speed, the public demo lets backend rules prepare the proposal when the machine is clear. The Google agent is then called only when it is not.
- After a browser reconnect a new voice session starts. Saved proposals remain, but the conversation itself is not restored.
- The free hosting plan sleeps when idle, so the first request can take up to a minute.

**Configuration Studio**

- Rooms and floors are rectangles, and buildings can't be rotated.
- The Studio doesn't show another person's draft changes live. A conflict appears when you save.

**Knowledge library**

- Scanned PDFs without text are refused.
- Sample procedures have no original file to download.
- Uploaded files are not scanned for malware.

**Platform**

- WebSocket tickets and rate limits are kept in memory, so they work for one backend instance only.
- Sign-in uses demo accounts. Sessions last 12 hours and can't be revoked individually.
- The Docker database uses one account for both the app and migrations.

Security details are in [Security findings](security/SECURITY_FINDINGS.md).
