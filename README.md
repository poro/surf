# Surf

A playable surfing game in the browser, built from code, physics and math. There is no game engine, no library, no build step and no asset file: the wave, sky, cliffs, surfer, textures and sound are all computed at run time.

## Run it

ES modules need to be served over HTTP, so opening `index.html` from disk will not work.

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>. You need a browser with WebGL2 (current Chrome, Edge, Firefox or Safari).

**Vercel:** import the repository, choose the "Other" framework preset, and leave the build command empty. The repository root is served as a static site.

Add `?demo` to the URL to watch the autopilot surf with the HUD hidden.

## Controls

| Keyboard | Touch or mouse | Action |
| --- | --- | --- |
| A / Left | Drag left | Turn up the face; spin in the air |
| D / Right | Drag right | Turn down the face; spin the other way |
| W / Up | Drag up | Pump for speed |
| S / Down / Shift | Drag down | Crouch and stall into the barrel; grab the rail in the air |
| Space | Tap, or a second finger | Launch near the lip, short boost lower down |
| R | | Restart |
| H | Hide HUD button | Cinematic mode |
| M | Sound button | Mute |

Sound starts with your first key press or tap.

## How to ride

- Drop down the face for speed, then climb. Linked turns pump the board faster than holding a line.
- Hit the lip with speed, or press Space in the upper half of the wave, to take off. Finish the rotation before you land: sideways and flat landings wipe you out, a 180 can be ridden away.
- Slow down with S to let the lip throw over you, stay low, then pump out. Barrel points per second keep growing until you leave.
- Different tricks in a row build the combo. Repeating one trick pays less each time. Bigger scores bring a bigger wave.

## The physics

- **Lip:** a ballistic sheet. Water leaves the crest horizontally and falls as `y = H - g t² / 2`, so the open barrel is as long as the peel speed times the fall time, `sqrt(2H / g)`.
- **Wave body:** a solitary-wave `sech²` back, and a face that steepens from a sinusoidal swell into the elliptical cavity of an overturning wave.
- **Board:** gravity projected onto the wave surface drives it. Fins turn momentum toward the nose, drag grows with speed squared, and drag acts relative to the water being drawn up the face.
- **Pumping:** a simplified model that adds speed in proportion to turn rate and steepness.
- **Air:** projectile motion, with the lip's shoreward push chosen so a normal jump comes down on the open face.

Steering, trim and the breaking point's pull toward the surfer are tuned for play rather than realism.

## Code map

| File | Role |
| --- | --- |
| `src/wave.js` | Parametric wave surface used by the physics |
| `src/shaders/wave.js` | The same surface in GLSL, plus water and wake shading. Keep in sync with `wave.js` |
| `src/surfer.js` | Riding, air, landing and wipeout dynamics |
| `src/body.js` | Surfer and board geometry, inverse kinematics, poses |
| `src/particles.js` | Spray, mist and the foam wake |
| `src/renderer.js`, `src/gl.js` | WebGL2 passes, volumetric cloud panorama, bloom, adaptive resolution |
| `src/shaders/` | Sky, noise, clouds, cliffs, post-processing |
| `src/coast.js` | Cliff height field |
| `src/camera.js`, `src/input.js`, `src/audio.js`, `src/hud.js`, `src/score.js` | What their names say |
| `src/autopilot.js` | Surfer AI for the title screen and `?demo` |
| `src/main.js` | Game loop |
