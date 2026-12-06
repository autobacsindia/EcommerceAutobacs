/**
 * App entry. The work-site task must be registered before anything else runs:
 * Android may start the app in the background (no screen) just to deliver a
 * "left the work site" event, and TaskManager needs the task defined by then.
 */
import './src/alarms/workSite';
import 'expo-router/entry';
