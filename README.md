# AR Music

Make music with your hands in front of a webcam. Every shape on the screen is a loop. Change the shape with your hands and the sound changes.

## Running it

1. **Easiest:** open `index.html` in Chrome (double-click it or drag it into the window).
2. **If the camera does not start, or you need Safari:** double-click `start.command`. It starts a local server and opens the page. If macOS refuses to run it, open Terminal, type `bash `, drag `start.command` into the window and press Enter.

Click "Turn on the camera" and allow access. The hints at the bottom of the screen take it from there. No internet is needed: the page is not allowed to use the network, so video and sound go nowhere.

## Gestures

A pinch is your thumb and index finger brought together.

| Gesture | What it does |
|---|---|
| Pinch on the shelf and pull | take an instrument |
| Pinch a shape and move | move it: left and right, up and down |
| Pinch the edge, pull out or push in | louder or quieter |
| Pinch the edge, slide around the circle | shift the rhythm |
| Two pinches on a shape, move apart or turn | volume and shift at once |
| One hand holds a shape, the other shows 1–5 fingers | that many corners, that many hits |
| Short pinch on a shape | turn the loop on or off |
| Short pinch on the edge | add or remove one hit |
| Pull the black tab with the wave | unfold the sound |
| Make a fist and hold it (in the unfolded view) | fold it back |
| Fist over the stage, down or up | master filter: darker or thinner |
| Two pinches together on an empty spot, pull apart | create a new shape; hand height picks the instrument |
| Take My sound from the shelf, then knock or say something | record your own loop |
| Carry a shape to the shelf and let go | remove it |

## What controls what

The circle is one turn of the loop, and the playhead runs clockwise. An angle on the circle is a moment in time.

| Shape | Sound | Rule |
|---|---|---|
| radius r | volume | `g = (r / r0)^1.5`, from −10.4 to +7.3 dB |
| rotation θ | rhythm shift | `Δt = θ / 2π · T`, snapped to a step |
| left, right | pan | `L = cos φ`, `R = sin φ`, total power stays constant |
| height h | brightness, filter cutoff | `f = f_min · (f_max / f_min)^h`, 24 dB per octave |
| n corners | n hits per turn | 3 gives a 3+3+2 pattern, 4 is even, 5 gives 3+3+3+3+4 |
| wave | timbre | one period is expanded into a Fourier series, up to 255 harmonics |

| Instrument | Circle | Filter |
|---|---|---|
| Kick | 1 bar | 110 Hz … 9 kHz |
| Snare | 1 bar | 800 Hz … 17 kHz |
| Hat | half a bar | 4 … 19 kHz |
| Bass | 1 bar, notes of the current chord | 130 Hz … 6 kHz |
| Melody | 2 bars, pentatonic | 260 Hz … 13 kHz |
| Atmosphere | 2 bars, chords; the outline is the volume around the circle | 170 Hz … 8 kHz |
| My sound | 1 bar, your recording | 180 Hz … 17 kHz |

Melody and bass take notes only from the chosen harmony, so you cannot play a wrong one.

**The unfolded view** shows one loop on two time scales. The top is one wave period: milliseconds, timbre. The bottom is one turn of the circle: seconds, notes and hits. Both lines are sculpted with a pinch, and the wave can be pulled with two hands at once. The bars on the right show how the harmonics change.

## Your own sound

Pull My sound from the shelf and allow the microphone. The loops go silent for a moment. Knock on the table, clap or say "aaa": recording starts by itself, stops when the sound ends (2 seconds at most) and turns into a loop. You can have several.

A sound with a pitch, such as "aaa", is tuned to the nearest note of the harmony, and the rows in the unfolded view move it along the scale. A knock is just played higher or lower. In the unfolded view you can also shape the loudness of the recording, reverse it or record it again.

## Phone

Turn the phone sideways. Every finger on the screen works like a pinch, two fingers on a shape stretch and turn it, and the number of corners is set at the top. The camera works too: stand the phone up and step back so that both hands are in the picture. If an iPhone is silent, check the ring/silent switch.

## Mouse and keyboard

Pressing the mouse works like a pinch. Wheel: size. Shift + wheel: rotation. Double-click: unfold.
`1`–`5` corners, arrows for size and rotation, `Enter` unfold, `Esc` fold, `M` mute the loop, `Delete` remove, `Space` pause, `R` record to WAV, `F` full screen, `B` hide the video, `D` latency panel.

## If something is off

- **Balloons or fireworks fly across the picture.** These are macOS Reactions, which respond to hand gestures. Click the green camera icon in the menu bar and turn off Reactions.
- **Pinches register poorly.** You need light from the front and the whole hand in the picture. Sensitivity is set by `pinchOn` and `pinchOff` at the top of `src/hands.js`. The `D` key shows the current pinch value.
- **Everything lags.** Wireless headphones add noticeable delay. Try the speakers or a cable.

## How it is built

| File | What it does |
|---|---|
| `src/engine.js` | sound: clock, instruments, filters, echo, reverb, limiter. Runs in the audio thread |
| `src/audio.js` | bridge between the page and the engine, WAV recording |
| `src/hands.js` | camera, MediaPipe model, smoothing, pinch, fist, finger count |
| `src/mic.js` | your own sound: listening, trimming, finding the pitch |
| `src/poses.js` | hand model for the drawn hints |
| `src/stage.js` | shapes and everything hands do with them |
| `src/unfold.js` | unfolded view: sculpting the wave, painting the loop |
| `src/draw.js` | drawing |
| `src/hints.js` | hints |
| `src/main.js` | start-up, buttons, mouse, keyboard |

There is no build step: edit a file and reload the page. To add an instrument, extend `KINDS` and `POLY` in `engine.js`, and `INFO` and `ORDER` in `stage.js`.
