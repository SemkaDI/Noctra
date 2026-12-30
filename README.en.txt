NOCTRA  /  Watch movies and listen to music together
Windows 10 and 11 x64  ·  0.13.0
By Semka, developed with help from AI. Noctra code is licensed under GPL-3.0-only.

GET STARTED
1. Extract the full ZIP into a new folder. Keep the runtime and all other files beside Noctra.exe. The Windows build includes Node.js, Playwright and FFmpeg.
2. Run Noctra.exe and choose English or Русский. Closing the language picker cancels startup. The previous choice is highlighted on the next launch.
3. Choose an installed browser and click Open room. For tab audio and website controls, use Chrome or Edge. Firefox also works for local playback.
4. Enter a name, choose a connection and optionally set a room password. Use a unique password and send it separately from the link. Click Join room.
5. Copy the guest link from the top bar. Never share the host address. Each guest chooses a language before entering their name. Guests can use different interface languages, audio tracks, subtitles and volume levels.
6. Close the host control window to end the session. Closing the browser alone may leave the server running.

CONNECTIONS
• Radmin VPN — install it on all PCs and join the same private network. The host can refresh the network list after starting Radmin. Allow only the required application and network in Windows Firewall.
• Tailscale Funnel — install Tailscale on the host PC, sign in and approve Funnel if prompted. Guests need a browser and the invitation.
• fxTunnel — install the CLI on the host PC using the link in Noctra. If prompted, sign in and confirm only a code from a session you started. Never share that code. Guests may need to click Continue on the fxTunnel warning page.
• Anyone with the guest link can enter an unprotected room. Public tunnel providers handle the traffic. Use a password, invite trusted people and close the room when finished. Do not share private URLs, screenshots of invitation codes or local profiles.
• In Settings → System, the host can choose how to handle helper apps on exit. Closing the Radmin window may leave its service active. If automatic fxTunnel shutdown is off, declining the exit confirmation keeps the room running.

RADMIN VPN OPTIMIZATION
• In a Radmin room, the host can select Settings → Video & network → Optimize Radmin VPN. Turn it on once friends join, ideally before pressing Play. Use Turn off optimization to undo it. It also resets when the room closes.
• Noctra uses the measured connection to each viewer to cap local movie and live stream quality individually. Missing checks wait for a pause. Test measures again. Each test sends 512 KiB and may follow a different route from WebRTC. A quality change may briefly buffer.
• Noctra sends file video in shorter bursts, increases the managed playback buffer and slows competing file uploads. The host's quality and Data saver settings stay in effect. Music and direct external links are unaffected.
• Noctra leaves Windows and VPN settings alone. The goal is smoother delivery under load. A lower network ping is not guaranteed.

PLAYBACK AND CONNECTION
• Movies preload during a shared three-second countdown. Ordinary pauses resume without repeating it. The host can turn it off under Settings → Video & network.
• Hover over the timeline or drag the slider for a preview of a local movie. External links show the time only.
• Settings → Video & network → Room connection measures the route to the room using a 512 KiB sample. A brief suggestion appears once when idle or paused. Retest after 20 seconds. WebRTC video may travel over a different path.
• The host sees the number tested and a suggestion based on the slowest measured route. Data saver is off by default. Turn it on and enter a total upload target in Mbps for local movies and live streams. This is a target, with possible peaks and a floor of 0.75 Mbps per viewer plus audio. External links and music are unaffected.
• Under Settings → Look & chat, the host can enable Crossfade tracks. Overlap lasts up to three seconds for consecutive compatible local tracks of at least six seconds each. Devices without independent volume control use normal transitions.

CINEMA
• Click Open movie or Paste path. Local files play from the host PC without a separate upload. Guests can save media sent to their browsers.
• For a direct HTTPS video link, everyone needs access to the URL. Only use sources you can share. A webpage address may require sharing the browser tab instead.
• Open YouTube / URL to add a supported video or page. For YouTube, use Open NOCTRA TV, click Go live and select that tab with audio. Website support depends on the site's player. Choose the episode on the original site if detection fails. Stop sharing to end the stream.
• In Queue, add files or links, move entries, play an item or remove it. Reset room clears the active list. Files on disk are unaffected.
• Play, pause and seeking are shared. Each viewer chooses audio and subtitles independently for supported files. Open Audio and subtitles to add an SRT or VTT file or adjust subtitle timing.
• Noctra saves playback positions for movies on the host PC. When reopening a movie, choose Resume or Start over. To clear saved positions, exit Noctra and delete positions.json from %LOCALAPPDATA%\Noctra.

VIEWER REQUESTS
• Use Queue for movies or Add music / + for tracks. Choose a file from your device or paste a link. YouTube goes straight into the queue. The host controls the order and starts playback.
• Files and direct HTTPS media links require approval. The host clicks Requests to review the sender, name, size or URL. Only accept media you trust. To turn off requests for this session, open Settings → Video & network → Let viewers add media.
• Keep the tab open until the upload finishes. You may cancel it. A video can be up to 8 GiB and a track up to 256 MiB. Temporary copies use up to 12 GiB on the host PC and are skipped during playlist export. They are deleted when no longer used or on normal shutdown. Files may remain after a crash.
• Direct links become visible to viewers on playback. Avoid private URLs and access tokens.

PLAYBACK AND CONNECTION QUALITY
• Click the fullscreen button, double-click the video or press F. Controls stay visible while paused. Move the pointer, tap or press a key to bring them back during playback. Press C to toggle chat and Esc to exit fullscreen.
• Stable high latency no longer prevents a quality increase. Viewer uploads slow down when the video buffer is low. A paused fxTunnel stream keeps its queued parts for up to 15 minutes of inactivity while the viewer stays connected.
• On high-latency links the player preloads more video and uses measured transfer speed and delay to decide where to resume after a bitrate change. A viewer with insufficient bandwidth may still need a lower bitrate.
• Hosts use Stream quality under the player to set the room limit for local movies and shared tabs. Viewers use My quality to choose Auto or a fixed level up to that limit. A personal choice affects only that viewer.
• Start with 6 Mbps for a movie. Use 3 Mbps if several guests repeatedly run out of buffer. Choose 8 or 15 Mbps for more detail when upload capacity permits. Each additional viewer needs bandwidth. Original can require far more than the other presets.
• In Auto, Noctra measures each viewer's delivery rate and playback buffer. When playback falls behind, the affected viewer may switch to a lower bitrate. Other viewers keep their current setting. Original may also fall back if playback stalls. Direct external URLs depend on the source server.
• The signal bars show room latency and stability, not Wi-Fi signal strength. The playback line shows buffered seconds and estimated drift. If the buffer keeps shrinking, pause briefly to let it refill. Try Ethernet or a less congested Wi-Fi connection and pause other uploads.
• Settings → Video & network includes WebRTC and an optional STUN address. Direct connections expose network addresses to peers. Enable WebRTC on both ends before playback. HTTP is used if a direct connection fails. The host can test GPU encoders here. CPU encoding remains available.

BACKGROUND MUSIC
• Go to Settings → Look & chat → Background music. The host can select a local audio file up to 60 minutes long or use Current track while a local song is open in Music. Noctra saves a separate MP3 on the host PC for future sessions. Removing the saved copy leaves the original intact.
• The track loops when the room is empty or the last item ends. Pausing or buffering stays silent. Each browser remembers its own background volume. Use the button at the top to mute it or start playback if the browser blocks autoplay.

MUSIC
• Select Music. Use Add music or + to choose one or more files, paste a local path, paste an HTTPS audio or YouTube link, or import a Noctra JSON playlist. Supported local formats include MP3, WAV, FLAC, M4A, OGG, Opus, AAC, WMA, AIF and AIFF.
• The host selects tracks from the shared playlist under chat. Shuffle keeps the current track playing. Toggle it again to restore the previous order. Repeat starts the playlist again at the end.
• Click the sliders next to + to edit or save the list. A playlist can hold 500 entries. A saved JSON file includes paths, names and links, not media files. Review the paths and links before sharing or importing it.
• The movie and music queues stay separate while the session is open. Files and seekable direct links return paused at the saved position. For live sharing, select the tab again.

CONTROLS
Space toggles playback. Left and right skip 10 seconds. Up and down change volume. M toggles mute. F toggles full screen. C toggles chat. Esc exits full screen.
In full screen, drag the chat header and adjust its transparency. Look & chat includes themes and ambient lighting. Picture-in-picture depends on browser support. In Firefox use its built-in video icon.

UPDATES AND HELP
This version ships without a trusted auto-install key. To update manually, extract the new release ZIP to a separate folder. Settings → System includes an optional update check. Installation requires approval and a trusted signing key. Keep your previous folder to roll back. If a browser cannot open, choose another installed browser. If port 8787 is in use, close the previous host instance. For source and documentation, visit https://github.com/SemkaDI/Noctra
