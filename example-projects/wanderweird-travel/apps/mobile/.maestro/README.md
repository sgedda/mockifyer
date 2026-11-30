# Maestro: Mockifyer scenario launch arguments

`launch-scenario.yaml` launches WanderWeird with a Mockifyer `scenario` launch
argument and asserts the login-screen label (`testID=mockifyer-scenario-label`).

This needs a development or release build. Expo Go cannot deliver launch
arguments to JS.

```bash
# From apps/mobile, with a debug/release APK already installed:
maestro test .maestro/launch-scenario.yaml -e SCENARIO=guide-demo-2
maestro test .maestro/launch-scenario.yaml -e SCENARIO=default
```
