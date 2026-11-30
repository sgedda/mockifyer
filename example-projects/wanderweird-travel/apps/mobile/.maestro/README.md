# Maestro: Mockifyer scenario launch arguments

`launch-scenario.yaml` launches WanderWeird with a Mockifyer `scenario` launch
argument, asserts the login-screen label (`testID=mockifyer-scenario-label`),
signs in, and asserts Discover's temperature (`testID=discover-temperature`).

The two checked-in scenarios use different temperatures so the launch argument
is visible in the app, not only on the label.

This needs a development or release build. Expo Go cannot deliver launch
arguments to JS.

```bash
# From apps/mobile, with a debug/release APK already installed:
maestro test .maestro/launch-scenario.yaml -e SCENARIO=guide-demo-2 -e TEMPERATURE=99
maestro test .maestro/launch-scenario.yaml -e SCENARIO=default -e TEMPERATURE=18
```
