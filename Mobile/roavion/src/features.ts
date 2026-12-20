/**
 * Features that are built but not shown to customers yet.
 *
 * GARAGE_3D — the 3D garage (/showroom). Off until it has real car models for
 * our top vehicles and real models of the parts we sell (owner, 2026-12-11):
 * today it has one sample car and parts drawn as simple shapes, and "Buy this
 * build" puts real products in the cart, so what a customer saw could differ
 * from what arrives. Turning it on needs a new app build anyway (the models
 * will load from the cloud, which is new code), so this is a build-time switch:
 * set EXPO_PUBLIC_GARAGE_3D=1 for that build.
 *
 * From 2026-12-21 (owner approved) eas.json builds every APK with it, and the
 * Developer head's "Garage (3D car)" feature switch decides whether customers
 * see it (useGarage3d in src/featureFlags.tsx: build flag AND switch).
 *
 * "My garage" (the saved vehicle behind "fits my car") is NOT this feature and
 * stays on.
 */
export const GARAGE_3D = process.env.EXPO_PUBLIC_GARAGE_3D === '1';
