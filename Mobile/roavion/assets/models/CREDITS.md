# 3D model credits

## toyota-hilux.glb

One file, two scenes: the car (the default scene) and `parts`, the bolt-on part
models the showroom fits on it. Built in two steps:

1. The car alone, from the Sketchfab download (command below).
2. `scripts/build-showroom-model.mjs --car <step 1 file> --parts <folder of the part downloads>`
   adds the parts (usage at the top of that script).

### The car

- **"2022 Toyota Hilux"** by **BHP3D** — https://sketchfab.com/3d-models/2022-toyota-hilux-82bd37c5065040098fb0b86e07fcb959
- Licence: **CC BY 4.0** — https://creativecommons.org/licenses/by/4.0/ (commercial use allowed with credit).
- **Changed:** made smaller for phones (fewer triangles, meshopt compression, WebP textures) with
  `gltf-transform optimize --compress meshopt --texture-compress webp --texture-size 1024 --simplify-ratio 0.3 --simplify-error 0.0008 --palette false --join-named false --instance false`.
- The app shows this credit on the showroom screen (`src/garage/showroom/models.ts`). Keep it there while this model is used.

### The parts

Each was cut out of its file, turned to face the car's front, made lighter (fewer
triangles, WebP textures, meshopt compression) and renamed `part_<key>`. Where it
sits on the car is set in `src/garage/showroom/scene.src.js` (`PART_MODELS`).

| Part (`part_<key>`) | Source | Author | Licence | Changed |
|---|---|---|---|---|
| `bumper` (bull bar) | ["Offroad Bumper"](https://sketchfab.com/3d-models/offroad-bumper-8a4c61ccd67e482ca56dd10614b18023) | T-FLEX CAD ST (Free) | CC BY 4.0 | turned, 30% of triangles kept |
| `snorkel` | ["Various Stainless Steel Snorkels"](https://sketchfab.com/3d-models/various-stainless-steel-snorkels-2eaae7e4cf4b4bc4bff40e0f9b7bc159) | billymodeler | CC BY 4.0 | one of the four snorkels, mirrored to the car's left, 45% of triangles kept |
| `roll-bar` | ["Ford Ranger Offroad"](https://sketchfab.com/3d-models/ford-ranger-offroad-7c94a52bf2f14060bd054f51f7b06d19) | UltraPatcher | CC BY 4.0 | only the bed bars kept, turned, shown in black powder coat |
| `led-bar` | ["Sunstrip LED Bar"](https://sketchfab.com/3d-models/sunstrip-led-bar-f7150dbddbf447489e7c986eba4f3d19) | CN Entertainment | CC BY 4.0 | turned to face forward, 20% of triangles kept |
| `bonnet-scoop` | ["Car hood scoop"](https://sketchfab.com/3d-models/car-hood-scoop-d9ba19529a414717b5b852855edd92f4) | Zyqwyx | Sketchfab Standard (no credit needed; given anyway) | turned, shown in the body colour |

CC BY 4.0: https://creativecommons.org/licenses/by/4.0/ (commercial use allowed with credit).
Sketchfab Standard: https://sketchfab.com/licenses (use inside a product allowed; the file itself
may not be handed out on its own).

The on-screen credit for all of these is in `src/garage/showroom/models.ts`. Keep it there while
the models are used.

Downloaded but not used: "ARB Wraith bumper" by Mathaous (CC BY 4.0), which the bull bar above replaced.
