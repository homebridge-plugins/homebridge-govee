# Change Log

All notable changes to `@homebridge-plugins/homebridge-govee` will be documented in this file.

## v11.44.0 (Pending Release)

### Changed

- chore(github): let Dependabot check for updates once a month, with small updates together
- feat(ui): use the shared settings page, and really remove devices with the remove buttons
- fix: reconcile reported light brightness after optimistic writes (#1371) (@Dojutsu)
- feat(lights): send OpenAPI scene selector commands LAN-first when LAN is available (#1433) (@ethanjnrg)
- chore: remove eslint and globals, which nothing uses directly
- fix(ui): give the settings page the same look as in the other plugins
- chore(github): use the default code scanning of github, without a workflow file
- chore(lint): turn off three old rules for vue files
- feat(purifier): add auto mode, and optional sleep and turbo switches, to the h7129 (#1441)
- chore(deps): dependency updates

## v11.43.8 (2026-12-30)

### Changed

- fix(heater): ignore the saved settings of modes that a heater is not using (#1440)
- fix(heater): remove the old fan tile of a heater that now has a full heater tile (#1440)
- fix(h713c): read and control the heater in the same way as the h7131 (#1440)
- fix(h713c): remove the night light tile, as this heater has no light (#1440)
- chore(deps): dependency updates

## v11.43.7 (2026-12-29)

### Changed

- chore(deps): update the antfu eslint config to v11
- fix(ui): show device names, ids and addresses as plain text in the settings page
- fix(lan): ignore a network scan answer without a normal device id and model
- fix(sensors): show thermometer readings when only an API key is used
- fix(appliance): keep a composter or plain fan tile in step with the device
- fix(heater): put the speed of a heater back when a new speed could not be sent
- fix(platform): start the local network updates when the AWS server cannot be reached
- fix(platform): refuse a tap on a saved device that is not connected yet, instead of ignoring it
- fix(openapi): wait longer before asking again when govee says there were too many requests
- fix(openapi): ask for states less often with many devices, to stay within govee's daily limit
- fix(openapi): keep the last known state when govee sends an empty value
- fix(heater): clear the error on a heater's fan tile when a new speed could not be sent
- fix(openapi): get states over the api for devices on AWS while the AWS connection is down
- fix(openapi): keep to the wait after too many requests when a saved device is not set up
- test: keep the cloud retry tests from failing when the disk is slow
- chore(deps): dependency updates

## v11.43.6 (2026-12-29)

### Changed

- fix(ble): hide the bluetooth address in the log line that asks to be reported on github
- chore(deps): dependency updates

## v11.43.5 (2026-12-29)

### Changed

- fix(platform): hide private details in the log lines that ask to be reported on github
- fix(valve): keep trying to turn off a plug shown as a valve when its time is over
- fix(platform): keep the devices in homekit when govee gives an empty device list

## v11.43.4 (2026-12-29)

### Changed

- fix(config): keep the sensor of a plug shown as a heater or cooler, so the plug stays in homekit

## v11.43.3 (2026-12-29)

### Changed

- fix(ble): send appliance and heater commands over bluetooth in the right format
- fix(fan): show the right speed in home when an h7105 or h7107 reports its speed
- fix(light): keep the newest on or off when a light or switch is tapped twice quickly
- fix(http): stop waiting for a govee login or logout that is never answered
- fix(http): let only the homebridge user read the saved govee certificate
- fix(heater): turn off a plug shown as a heater or cooler that is still on after a restart
- fix(heater): turn off a plug shown as a heater or cooler when its sensor stops reporting
- fix(platform): keep trying to reach the govee cloud when it is not there at startup
- fix(platform): stop reading the folder with saved device details every two minutes
- fix: use the modes each heater, purifier and ice maker lists over the govee api
- fix(heater): show a plug shown as a heater or cooler as on when it is turned on by hand
- chore(deps): dependency updates

## v11.43.2 (2026-12-28)

### Changed

- docs: use the new certified by homebridge badge in the readme
- fix(lan): keep homebridge running when there is no network at startup

## v11.43.1 (2026-12-28)

### Changed

- fix(install): stop running a script when the plugin is installed
- chore(deps): dependency updates
- test: expect the aws deprecation warning only on node.js 24 and newer

## v11.43.0 (2026-12-27)

### Changed

- fix(humidifier): read the h7145 tank-off flag also after the humidifier stops (#1414)
- fix(openapi): log at debug how long each startup request to govee takes (#1414)
- fix(humidifier): open the h7145 water tank tile when the tank runs dry (#1414)
- fix(lan): keep looking for lan devices when none answer at startup (#1432)
- fix(ble): let a light reconnect after a bluetooth connection timeout (#1434)
- fix(openapi): skip the app's general group, which is not a real device (#1435)
- fix(lan): trust a light's own lan state over an old one from govee's cloud (#1438)
- fix(sensors): show the h5106's readings on OpenAPI-only setups (#1296) (#1436) (@gna-phetsarath)
- feat(sensors): show the h5106's PM2.5 reading and rating on OpenAPI-only setups (#1437) (@gna-phetsarath)
- docs: link to the openapi control page
- chore(deps): dependency updates

## v11.42.0 (2026-12-13)

### Changed

- fix(aws): learn which lights answer commands, and remember it, so a lost one is resent (#1370)
- fix: detect matter models from govee's matterId and add r707a, h60b2 and h607c (#1404) (@ethanjnrg)
- feat(lights): support LAN-first ptReal scene selector without an OpenAPI key (#1405) (@ethanjnrg)
- feat(lights): support sceneType 6 in LAN-first ptReal scene selector (#1406) (@ethanjnrg)
- fix(heaters): fix h7131 heater auto mode, fan tile and level slider in home (#1408) (@zmanuel1234)
- feat(lights): support Tap-to-Run scenes and stable input IDs in scene selector (#1407) (@ethanjnrg)
- feat(humidifiers): add an optional auto mode switch for the h7145 and its family (#1414)
- feat(humidifiers): allow mist level 9 on the h7143, h7145, h7148 and h7149 (#1414)
- feat(lights): add optional Tap-to-Run switch accessories (#1413) (@ethanjnrg)
- fix(leak): take a leak sensor's online state from the record the govee app uses (#1421)
- feat(lights): add sceneSelectorScenes allowlist to curate scene selector inputs (#1419) (@ethanjnrg)
- fix(sensors): drop the humidity tile from the h5310 pool thermometer, it has none (#1423)
- fix(sensors): accept a 47 character device id for a thermometer in the settings (#1423)
- fix(leak): stop reporting the openapi online state a leak sensor ignores as unrecognised (#1421)
- feat(sensors): show the h5610 meat thermometer's probe temperatures from its broadcast (#1425)
- feat(lights): add opt-in TV Sync modes in scene selector for H2A41 (#1427) (@ethanjnrg)
- feat(sensors): show the probe temperatures of the h5191, h5192, h5194, h5196, h5198, h5199 (#1425)
- feat(lights): support sceneType 1 and Sunrise in scene selector (#1426) (@ethanjnrg)
- feat: add a passwordFile setting to read the govee password from a file (#1422) (@zmanuel1234)
- feat(ui): add Scene Picker tab using shared HTTP client (#1420) (@ethanjnrg)
- fix(ui): stop ticking a scene in the scene picker failing with initialFlags is not defined
- fix(ui): make the scene picker match the homebridge ui and fit on a phone
- feat(ui): add per-device AWS LAN Control toggle button for lights (#1429) (@ethanjnrg)
- feat(lights): give the r1250 ceiling light the same main and background zones as the h1250 (#1431)
- fix(openapi): keep the api key out of the log when the live event connection opens
- fix(humidifier): open the h7145 water tank tile while the tank is off the base (#1414)
- chore(deps): dependency updates

## v11.41.0 (2026-11-22)

### Changed

- fix: say what govee replied when the device list comes back empty (#1402)
- fix: turn a light back on when home sends on just after setting it to 0%
- fix(aws): keep one aws connection id across starts, commands stopped reaching lights (#1370)
- feat(fans): add a hideFan option to show a ceiling fan's lights only (#1403) (@viccao)
- fix: send the new colour, not the old one, to fan, heater and humidifier lights
- chore(deps): dependency updates

## v11.40.0 (2026-11-14)

### Changed

- fix(ble): match sensor readings when BlueZ reports upper-case addresses (#1378) (@floringae)
- fix(lan): keep scanning for devices when the first scan finds none (#1374) (@matt-royal)
- fix(h601c): keep adaptive lighting on in the evening, the light stops at 2700k (#1376) (@tarun101)
- fix(lan): refresh known device addresses after rediscovery (#1377) (@ethanjnrg)
- fix(lan): revoke stale routes when addresses are reused (#1377) (@ethanjnrg)
- fix(scenes): fetch diy scenes from their own list, so the selector shows them (#1375)
- fix(aws): send a command again when a device that normally answers stays quiet (#1370)
- feat(outlets): add an option to ask an outlet for its status every minute (#1379)
- ci: update github actions to their latest versions (#1380)
- fix(outlets): keep the decimals of an outlet's power reading (#1379)
- fix(lights): keep adaptive lighting on after a restart (#1382) (@StefanRiese)
- fix(leak): stop the h5059 and h5830 showing an old leak, the app reads their probes (#1381)
- fix(openapi): clear a leak when the sensor reports it is dry (#1381)
- fix(aws): start aws without waiting for the openapi live connection, it can retry for ever (#1383)
- fix(lights): keep adaptive lighting on after a restart when it ran while the light was off
- fix(http): log in even when the tap-to-run server is down
- fix(aws): give each start its own aws connection id, so two instances on one account both work
- fix(openapi): show presence from the h5127's live events, they were being read as a leak
- fix(http): log in again once when govee stops accepting the account token
- feat(purifiers): show the filter life left, when govee's api reports it
- fix(lights): keep the h6022 and h60a1 to the colour temperatures they can show
- feat(humidifiers): show when the water tank has run dry, when govee's api reports it (#1294)
- fix(h1310): stop the fan light throwing on every switch when there is no api key (#1384)
- fix(h713b): put the heater back on the handler its controls worked on (#1386)
- fix(aws): apply a light's aws brightness scale to 254 setting, which was ignored
- fix(ble): on a mac, point a bluetooth permission error at the privacy setting, not setcap
- fix(sockets): show a socket as a heater again, it failed with "not a constructor" (#1388)
- fix(valves): turn a valve off after its duration when it was on before a restart (#1387)
- fix(ble): connect to bluetooth-only lights on linux (#1390) (@ldtnz)
- fix(http): fetch tap-to-runs with the account token (#1391) (@StefanRiese)
- fix(ttr): keep the account topic out of the tap-to-run debug line (#1392) (@StefanRiese)
- fix(ttr): read scene codes from govee's preset tap-to-runs (#1393) (@StefanRiese)
- fix: read the h7142's humidity, which showed 0% (#1294)
- fix(openapi): keep a toggle's state when govee reports it as empty (#1395)
- feat: show the h7107's room temperature (#1394)
- fix: lead the h7107's tile with the fan
- fix(scenes): cap the scene selector at 97 scenes, so lights with more still show it (#1362)
- fix(h7107): ask the fan for its status every minute, so its temperature stays current (#1394)
- fix: treat the h600c and h6008 bulbs as matter models (#1399) (@R-STR)
- fix(lights): switch a light off when home sets it to 0% (#1397)
- feat(h60b2): control each head of the tree lamp as its own light (#1395) (#1400) (@ethanjnrg)
- fix(lights): name each zone light in the home app (#1400) (@ethanjnrg)
- fix(lights): follow a zone light's saturation, as the main light does (#1400) (@ethanjnrg)
- fix(lights): send a zone light's white again after a colour (#1400) (@ethanjnrg)
- fix(lights): ask for a zone light's state after a whole-light change (#1400) (@ethanjnrg)
- feat(h60b2): set a head's white as kelvin, on its white leds (#1400) (@ethanjnrg)
- fix(lights): show a zone light's colour in home when it changes elsewhere (#1400) (@ethanjnrg)
- feat(lights): switch a sync box's hdmi input from home, when govee's api lists it (#1289)
- ci: publish releases with node.js v26, the current lts
- chore(deps): dependency updates

## v11.39.1 (2026-10-18)

### Changed

- fix(scenes): cap the selector at 98 scenes, homekit allows no more inputs on one accessory (#1362)
- fix(h5106): remove the battery tile, the device is usb powered with no battery (#1296)
- fix(payload): warn about a repeated unknown command once, not on every transaction id (#1363)
- fix(payload): log the video mode broadcast at debug, there is nothing a tile could show (#1363)
- fix(aws): read the identity file in javascript, the system openssl refuses its legacy ciphers
- chore(deps): dependency updates
- fix(leak): report a leak from an unread alarm on the device record, the message list can be empty for gateway sensors (#1356)
- fix(scenes): fetch scene lists one at a time and retry a rate limit, warning when a device gets no selector (#1362)
- fix(brightness): default aws brightness to 0-100, scaling only the models that count to 254 (#1364)

## v11.39.0 (2026-08-28)

### Changed

- feat(kettle): show which slot the target temperature comes from
- fix(h1370): send fan power to the fan not the lights, and add the light tiles and oscillation
- feat(ice-maker): control the H8120 night light and ice making with its real app commands (#1250)
- feat(h601f): main and ambient light tiles with per-light power and correct brightness (#1223)
- feat(scenes): a scene selector dropdown with scenes, snapshots and diy scenes (#1360)
- fix: colour picks raced one behind, and colour echoes desaturated the pick (#1361)
- fix(h5106): skip command ack frames the monitor was reading as impossible temperatures (#1296)
- chore(deps): dependency updates

## v11.37.1 (2026-08-21)

### Changed

- fix: recognise a govee feature hub group as a group, instead of reporting it as an unsupported device
- chore(deps): dependency updates

## v11.37.0 (2026-08-14)

### Changed

- fix: give the H1310 and R1310 ceiling fans their own handler, with the light they were missing (#1352)
- fix: scale the H1310 and R1310 fan speed to the six steps they have, not the H1370's twelve (#1352)
- fix: stop a fan ignoring the first speed asked of it after a restart
- chore: log what each govee capability accepts, not only that it exists, in debug mode
- fix: take a ceiling fan's speed count from the fan itself, rather than from its model (#1352)
- fix: send the H1310 and R1310 brightness on the scale they accept, so the light stops landing at a third (#1352)
- fix: stop reporting success for a command sent on a connection the device does not have enabled
- feat: give the H1310 and R1310 a separate tile for each of their two lights (#1352) (#1353) (@ekalp)
- fix: keep a speed scale for a ceiling fan model that is not in the table
- fix: only give the H1310 and R1310 two light tiles when each has a switch of its own to send (#1352)
- fix: lead a thermo sensor's tile with its temperature, not its humidity, when shown as a thermostat (#1354)
- docs(schema): describe what the thermo sensor extra switch setting actually does now (#1354)
- feat: let a ceiling fan that can reverse be switched between forward and reverse from the fan tile (#1352)
- fix: stop calling a ceiling fan's speed report unrecognised while the fan is off (#1352)
- fix: read a ceiling fan's airflow direction from what the fan reports, so the tile follows the govee app (#1352)
- fix: show each of a ceiling fan's two lights as on or off from what the fan reports (#1352)
- fix: lead a ceiling fan's tile with the fan rather than one of its lights (#1352)
- fix: read a ceiling fan's light from what it says about its lights, not from whether the fan has power (#1352)
- fix: stop calling a ceiling fan's light status unrecognised on a handler that reads it (#1352)
- fix: stop reporting govee's command receipts as messages the plugin did not understand (#1352)
- fix: read whether a ceiling fan is turning from the fan itself, not from its lights (#1352)
- fix: switch a ceiling fan on with its own switch, not with a command that turns its lights on (#1352)
- fix: put a ceiling fan's shared brightness and colour on one light tile, as the fan has only one of each (#1352)
- fix: switch a ceiling fan's light off instead of dimming both its lights to nothing (#1352)
- chore(deps): dependency updates

## v11.36.0 (2026-08-11)

### Changed

- fix: stop reading an h7173 startup frame as a kettle preset temperature (#1351)
- fix: call the kettle's first temperature slot the target, not preset 1 (#1337)
- feat: show how long the kettle will keep the water warm for (#1337)
- fix: keep saving eve history for a device with a slash in its name
- fix: write eve history atomically, so an interrupted write cannot corrupt it
- fix: recover from an unreadable eve history instead of retrying forever

## v11.35.0 (2026-08-09)

### Changed

- feat: control the H1250 zones with the device's own frame, as govee ignores its toggles (#1343) (@Principe1218)
- fix: explain in the log when zone tiles are missing because aws credentials are not set
- fix: restore debug logging when the plugin runs in a child bridge
- fix: turn adaptive lighting off when a colour is chosen outside HomeKit
- fix: send a colour change when only the saturation moves, on every night light
- fix: listen for saturation on the main light too, not only hue
- fix: accept 20-byte H5106 status frames (#1345) (@danieloleary)
- fix: stop rescaling the H1250's brightness, since it already counts to 100 over AWS (#1347) (@Principe1218)
- feat: give the H1250's zones independent color and brightness (#1346) (@Principe1218)
- fix: stop a lan scan that cannot reach the network from crashing the bridge
- fix: apply the openapi disable and refresh settings instead of asking for them to be removed
- fix: say once when a bluetooth reading arrives for an unknown device, not on every broadcast
- fix: reject a refresh time so large it would make the plugin poll every millisecond
- fix(H5054): don't let a slow leak warning block other sensors (#1348) (@danieloleary)
- fix: mark sensor batteries low at the configured threshold (#1349) (@danieloleary)
- feat: show whether the kettle is heating, keeping warm or idle (#1337)
- fix: give the H5106 a battery service, so its low battery setting does something
- fix: stop a light's broadcast being mistaken for an h5101 sensor reading
- fix: follow a device renamed in the govee app, instead of keeping its first name forever (#1344)
- fix: say why the bluetooth adapter would not start, rather than only that it timed out (#1344)

## v11.34.1 (2026-08-06)

### Changed

- fix: log unrecognised device status at debug, not as a warning per frame (#1341, #1342)
- chore(deps): dependency updates

## v11.34.0 (2026-08-05)

### Changed

- fix: implement the H7105 oscillation toggle, which threw a not-implemented error (#1339)
- fix: stop the purifiers reporting their startup status as unrecognised scenes (#1340)
- fix: report unrecognised device status as status rather than as scenes (#1340)
- fix: include the payload when reporting an undecoded sensor's messages (#1340)
- feat: show the kettle's water temperature, once a reading has actually arrived (#1337)
- chore(deps): dependency updates

## v11.33.1 (2026-08-04)

### Changed

- fix: stop the kettle reporting its startup status as unrecognised scenes (#1337)
- fix: stop reporting a bluetooth broadcast that carries no data to read (#1338)
- fix: report an unrecognised code once per kind, not once per value it carries (#1338)
- chore(deps): dependency updates

## v11.33.0 (2026-08-03)

### Changed

- fix: stop shipping the test files to npm, since they are only needed in the repository
- fix: BLE device control on macOS by resolving peripherals via advertised name (#1336) (@Perafan18)
- fix: implement the H7107's oscillation toggle, which threw a not-implemented error when tapped (#1334)
- fix: also send the H7107's oscillation command as the multiSync frame the fan itself uses, since the first shape only turned it off sometimes (#1334)
- fix: send the H7107's oscillation-off command without the swing-range bytes, matching the zero-tailed frame the fan echoes back (#1334)
- feat: add support for the H8121 and H8122 ice makers, with small, medium and large ice sizes (pending owner confirmation)
- fix: send the H6102 the colour command its firmware expects, since the previous one was accepted but ignored (#1332)
- fix: read the H5179 sensor's temperature from its own bytes, since it was picking up part of the humidity and reporting slightly wrong
- feat: log govee sensors whose bluetooth broadcast is not recognised, so unsupported models can be identified
- feat: report unrecognised device data in one line with the model, firmware and connection, so it can be sent in without follow-up questions
- feat: work out for itself whether a heater reports the room temperature, and add the H7137 and H713E
- feat: add support for 85 more light models, covering everything currently sold that was missing
- feat: add 24 more light models, three thermo-hygrometers and a leak detector
- feat: add the H7103 and H7112 fans and the H5085 plug, with unknown controls saying so instead of guessing
- feat: give every appliance type a starting handler, so a new model works for on and off and asks for the rest
- refactor: point models that behave identically at one shared handler instead of copies of the same file
- fix: refuse to send a bluetooth command too long to fit in a packet, rather than sending a longer one the device quietly ignores
- test: record what every supported model turns into, so a change can be shown to have altered nothing
- feat: work out what an appliance can do from what the device itself reports, so a model nobody has written down still gets the right controls
- feat: offer oscillation and the child lock on any appliance that reports having them, driven through govee's api rather than needing that model's command codes
- refactor: point three more models at a shared handler instead of a near-copy of the same file, keeping each one's behaviour exactly as it was
- fix: give the H7124 the air quality handling the H7123 already had, so a poor reading is named properly and stops being logged over and over (#1261)
- refactor: point the H7151 and H7111 at the handlers they were byte-for-byte copies of
- refactor: build the ice maker size codes from the model rather than writing both orderings out by hand
- refactor: build the switch and outlet tiles of a multi-socket device from one handler instead of two copies of it
- fix: move the H7152 dehumidifier's speed slider when it reports a new speed, which until now only the H7150 and H7151 did
- refactor: point the H7101 and H7111 fans at the H7100 handler they matched command for command
- feat: give a diffuser model that has not been worked out yet the same starting handler the other appliances have, so it works for on and off
- refactor: choose a device handler from a table, so adding a device type no longer means editing the platform
- refactor: move the settings parsing into its own file, away from the code that talks to devices
- refactor: move the work of describing a device to its handler into its own file
- refactor: move the rules for combining govee's device lists, and for letting go of a device that has gone, into their own file with tests
- test: check what the plugin sends over aws, the local network and the public api, none of which was covered before
- feat: say when govee has not listed a capability the plugin is about to use, since the request then succeeds and the device does nothing
- docs: note that the local network api accepts the raw command form, which is how scenes work without the cloud
- refactor: give every device one shared starting point, so the way a failed command is reported and undone is decided in one place rather than a hundred
- feat: recognise eleven more meat thermometers, which report what they send so their readings can be worked out, and stop the one already known printing its whole update as a warning
- feat: add the H5161 power strip and give the H7184 kitchen composter an on and off switch
- feat: recognise three more sensors, which report what they send, and say plainly in the log why a sensor has no tile yet
- feat: add ble encryption for the H3001 solar string lights, which silently ignore unencrypted frames (#1328) (#1335) (@dominick-han)
- fix: mention an unrecognised bluetooth broadcast once, and only for one of your own sensors, since a scan also hears your lights and the neighbours
- fix: say "device(s)" in the connection summary, since the count is often one
- fix: stop the macOS bluetooth scan leaving its timer running once the device has been found
- docs: say that macOS bluetooth support is new and ask for reports, rather than stating it works
- chore(deps): dependency updates

## v11.32.1 (2026-08-02)

### Changed

- docs: add node 26 to the supported node versions
- fix: read the H5106 monitor's temperature and humidity from the http device list too, so accounts whose aws channel never delivers still get readings (#1322)

## v11.32.0 (2026-08-02)

### Changed

- chore(github): use the shared homebridge action to deprecate past pre-releases
- chore(github): allow the pre-release keep count to be set when running the deprecation workflow
- feat(ui): hide or show a device in homekit from the my devices tab
- chore(deps): dependency updates
- style(ui): standardise the custom ui layout and sync the support tab with the readme
- chore(deps): override help-me to v5 to clear the high brace-expansion security advisory from the aws-iot dependency chain
- feat(ui): add a remove all devices action to the my devices tab (#1323)
- feat: add support for the H5089 smart plug, exposing its outlet and built-in light as separate switches (#1323)
- chore: declare the supports-hap transport keyword for the homebridge ui
- feat: add support for the H60B3 uplighter as an rgb light (#1325)
- feat: add support for the H5901 water timer through the govee openapi (#1324)
- fix(fans): map rotation speed as a percentage on every fan model, so homekit stops showing speeds like 7% and the top of the slider means full power (#1326) (#1327) (@cwhett)
- chore: log what each device can do according to the govee openapi, in debug mode, to make working out new device support quicker
- chore: decode the status codes a device reports into readable hex in debug mode, so support for new device features can be worked out from a normal log
- feat: add the H5089 night light as a homekit light tile with on, off and brightness (#1323)
- fix: send the H5089 night light commands as the newer ptIot type the plug listens for, instead of being silently ignored (#1323)
- fix: also send the H5089 night light the command shape the supported govee purifiers use, since mirroring the plug's own status code was not enough on its own (#1323)
- fix: stop sending a per-outlet value to the govee api, which rejected every press with a parameter out of range error on two-outlet plugs (#1323)
- fix: hide the H5089 night light tile until its commands are worked out, rather than showing a control that does nothing (#1323)
- feat: add support for the H3001 solar string lights as an rgb light (#1328)
- fix(fans): rebuild the fan service once when it was cached under the old speed scale, so the top of the slider stops setting the slowest speed (#1326) (#1327) (@cwhett)
- fix: show the H5089 night light tile again, but refuse control commands, so it reports the real state instead of quietly ignoring taps (#1323)
- fix(ice-makers): stop the home app showing an ice size of 0 when one has never been set (#1329) (#1330) (@cwhett)
- chore: add a test setup with tests for the shared helper functions
- chore(github): run the build and tests in ci, on node 22, 24 and 26
- chore: use the same lint setup across every plugin
- chore: add a changelog:sync script to populate the pending section from the commits
- chore(deps): refresh the lock file for the eslint config bump
- fix(ble): size the update queue timeout from the connection stages, so a slow device still has time to send its command (#1328)
- chore: count a repeated commit subject once when syncing the changelog
- chore(github): check the changelog against the commits in ci
- fix(openapi): report govee's own reason when it refuses a command, instead of the command appearing to succeed (#1324)
- fix: report why a command failed instead of claiming no connection method was available (#1324)
- fix(ble): use the segment-based colour command for the H617A, whose LEDs ignore the simple RGB colour commands (#1332)
- feat: add support for the H1250 ceiling light pro as an rgb light (#1333)
- fix: stop rescaling the H6022's aws brightness reports, which are already a percentage, so its brightness stops bouncing to a wrong value after every change

## v11.31.0 (2026-07-24)

### Added

- feat(lan): add a `lanScanSubnets` option to scan given subnets directly, so lan devices on a different subnet from homebridge can be found (#1323)

## v11.30.1 (2026-07-23)

### Changed

- fix: use 0-100 aws brightness for h1401 and h6008, so they stop jumping to full or 1% (#1321) (@rroach3753)

## v11.30.0 (2026-07-21)

### Changed

- chore(ble): let noble apply its own adapter timeout instead of racing a second one
- fix: restore aws brightness scaling, so lights reach the brightness asked for (#1262) (@gradyg21)
- fix: skip a periodic sync when the previous one is still running, so slow responses stop stacking up (#1256) (@schwaggy)
- fix: work out whether the openapi sensor temperature is celsius or fahrenheit (#1269) (@tdporter)

## v11.29.3 (2026-07-21)

### Changed

- chore: log the raw sensor payload to diagnose thermometers reading too high (#1269)

## v11.29.2 (2026-07-18)

### Changed

- fix: update `allowScripts` with update ble lib

## v11.29.1 (2026-07-18)

### Changed

- chore(deps): dependency updates

## v11.29.0 (2026-07-16)

### Changed

- feat: add support for the H801D downlight (#1320) (@kwameasannte42)

## v11.28.0 (2026-07-15)

### Changed

- fix: use the sender address when a lan scan response omits the ip field (#1313) (@seandavidtm)
- chore(github): update the setup-node action to v7
- feat: add support for the G25 Edison Bulb H14C1 (#1319) (@nextdaytech)

## v11.27.1 (2026-07-15)

### Changed

- fix: do not treat lights controllable via the openapi as bluetooth only (#1263) (@methodicallychaotic)
- fix: do not initialise matter-ignored devices found on the lan (#1315)
- fix: never pass external accessories to the homebridge cache so saving no longer fails
- chore: remove the looking-for-maintainers message
- fix: restore the online status update helper for thermo and leak sensors (#1317)
- fix: skip app device groups found in the http device list (#1317)
- fix: only treat fresh real-time gateway records as leak events, not periodic sync records (#1314)

## v11.27.0 (2026-07-13)

### Changes

- feat: add fan and light control for the H1370 ceiling fan (#1307)
- feat: add support for the new R-prefix light and fan models (#1313)

## v11.26.1 (2026-07-12)

### Changes

- fix: report leak events relayed by a wifi gateway over AWS (#1276)
- chore: dependency updates

## v11.26.0 (2026-07-12)

### Changes

- feat: add support for the H609D Galaxy Light Projector (#1298)
- fix: never remove accessories based on a failed device fetch (#1264)
- fix: skip Govee app device groups from the OpenAPI device list (#1309)
- feat: add under-construction support for the H1370 fan (#1307)
- fix: use the segment-based BLE colour command for the H617E (#1290)
- fix: send the on command first so scenes from off apply their colour (#1277)

## v11.25.0 (2026-07-12)

### Changes

- fix: parse water leak detection from the openapi response (#1276) (#1312) (@dev-d)
- feat: add support for the Edison Bulb H14C0 (#1302) (@starrlord)
- feat: add support for the H1270 ceiling light with independent zone control (#1306) (@x86txt)
- fix: H7111 HomeKit rotation speed percentage mapping (#1310) (@u2jrmw)
- fix: clamp H7123 air quality to HomeKit range (#1261)
- fix: hide matter devices when ignoreMatter is enabled (#1287)
- feat: add H70C5 to the matter exclusion list (#1300)
- fix: clearer error when Govee login returns no token
- chore: update actions/checkout to v7
- chore: dependency updates
- fix: show temperature on the HomeKit tile for sensors
- feat: add support for new light models
- chore: allow install scripts for native BLE/USB dependencies

## v11.24.0 (2026-05-31)

### Changes

- feat: add support for Lantern Floor Lamp H1630 (#1284) (@alexjsp)
- feat: add support for various new models
- fix: ignore undefined battery values to stop characteristic warnings (#1266)
- fix: guard against NaN temperature values to stop characteristic warnings (#1291)
- chore: dependency updates

## v11.23.0 (2026-05-16)

### Changes

- feat: add support for Floor Lamp H16B0 and Table Lamp H1741 (#1279) (@gzimbric)
- feat: add H5140 Smart CO2 Monitor support (closes #1179) (#1281) (@itskevinb)
- chore: dependency updates
- fix: self-heal invalid TTR token without full re-login
- chore: fix deprecation workflow script
- feat: add H8025 light model

## v11.22.0 (2026-05-05)

### Changed

- fix: add missing device files for ice-maker
- fix: move `H5107` and `H5171` to thermo-sensors
- fix: remove duplicate `H60B0` from device list
- feat: added command builder for openapi
- chore: dependency updates
- fix: enable debug logging on ice-maker devices
- feat: add 'on base' contact sensor for kettle
- chore: dependency updates

## v11.21.0 (2026-04-09)

### Changed

- refactor: add `ble-protocol.js` constants module and replace magic hex values in BLE commands
- refactor: add `device-capabilities.js` for per-model protocol overrides
- fix: use per-model `cmdVersion` for AWS status requests
- fix: use per-model BLE write characteristic UUID
- refactor: extract command builder from `sendDeviceUpdate()`
- refactor: extract response parser from `receiveDeviceUpdate()`
- refactor: use unitless integer speed for fans, humidifiers, and dehumidifiers
- feat: add auto mode as highest speed step for all fans
- feat: add nightlight control for purifiers H7122, H7123, H7124
- feat: add ice size selection for ice makers
- fix: color temp BLE command for extended color models
- fix: guard against undefined command values in `ptReal`
- fix: consolidate device quirk lists
- chore: dependency updates

## v11.20.0 (2026-04-05)

### Added

- feat: send + receive commands via openapi

### Changed

- fix: string radix in fakegato toString call
- fix: fakegato unsubscribe removing wrong service
- fix: fakegato immediate callback missing averaging

## v11.19.0 (2026-04-04)

### Added

- Add Govee OpenAPI support and API key config (#1252) (@asisosahan)
- support `H1401` light model

### Changed

- fix ble client error on close if not initialised
- dependency updates
- various fixes and improvements
- fix missing device file for `H7149` humidifier
- remove support for node `v20`
- fix http login

## v11.18.0 (2026-03-24)

### Changed

- dependency updates + maintenance
- fix: http setup call connection properties
- added various new models, updated matter ignore list

## v11.17.0 (2026-02-27)

### Changed

- dependency updates + maintenance
- added more matter models to ignore

## v11.16.0 (2026-02-22)

### Changed

- update `matterModels` with model `H61D5` (#1237) (@R-STR)
- use `reuseAddr` to prevent `EADDRINUSE` on restart
- updated dependencies

## v11.15.0 (2026-02-16)

### Changed

- mark `H600B` as matter-enabled for ignore (#1224) (@pgib)
- fix BLE control characteristic UUID regression (#1208) (@duggan)
- add post-write delay and fix debug log formatting (#1208) (@duggan)
- dependency updates
- add new light models to constants
  - `H601F`, `H60B0`, `H8066`, `H8076`, `H80A1`
- updated dependencies + lint rules
- update workflow action versions
- fix deprecate past releases script

## v11.14.0 (2025-12-28)

### Changed

- add `H600D` to native matter models (#1213) (@R-STR)
- add support for `H8015` light bulb (#1221) (@zionsnider)
- add `H619D` to native matter models
- add support for `H8811` light device
- determine debug mode from `-D` flag
- dependency updates, fix `patch-package`

## v11.13.0 (2025-12-15)

### Changed

- new light model: `H6871`
- dependency updates

## v11.12.1 (2025-12-05)

### Changed

- update workflows and npm publish via oidc
- dependency updates

## v11.12.0 (2025-11-30)

### Changed

- add support for `H80C5` lights
- fix `DEP0187` deprecation warning retry

## v11.11.0 (2025-11-29)

### Changed

- update readme badges (use `shields.io`)
- feat: add support for `H6671` and `H6672` (#1200) (@fish-sammy)
- update dependencies
- improvements to ble error catching and logging
- improvements to `H7107` fan commands
- fix `DEP0187` deprecation warning
- added support for new devices
  - lights:
    - `H6020`, `H6095`, `H60C1`, `H61D6`, `H66A0`, `H66A1`,
    - `H6841`, `H7026`, `H7056`, `H7073`, `H707A`, `H7087`,
    - `H7094`, `H70B6`, `H806A`, `H80A4`, `H8840`, `H8841`
  - thermo-sensors: `H5112` (untested)
  - template: `H5140` (to be implemented)

## v11.10.0 (2025-09-07)

### Other Changes

- reorder and more logging in shutdown function
- refactor ble clients for better stability

## v11.9.0 (2025-09-03)

### Notable Changes

- added light model: `H702A` (#1159) (@lucavb)
- added light models: `H702C`, `H61B8`, `H61B9`

## v11.8.0 (2025-08-29)

### Notable Changes

- added light models: `H808A`, `H7076`, `H6011`, `H702B`

### Other Changes

- updated dependencies

## v11.7.0 (2025-07-26)

### Notable Changes

- added light models: `H600C`

## v11.6.0 (2025-07-26)

### Notable Changes

- added light models: `H6007` & `H6631`

### Other Changes

- updated dependencies

## v11.5.1 (2025-07-24)

### Other Changes

- dependency updates

## v11.5.0 (2025-07-18)

### Notable Changes

- added light models: `H6038`, `H60B1` & `H60B2`

## v11.4.0 (2025-07-18)

- ⚠️ This update will remove and re-add any H7105 fan accessories in your Homebridge setup.
  - It will replace the 0-100% rotation speed with a unitless rotation speed characteristic.
  - The new rotation speed values (0-12) will better match the speeds from the Govee app.

### Notable Changes

- add option to hide fan light for H7105
- use unitless rotation speed for H7105
- fix updating swing mode for H7105 when externally controlled
- temporarily disable controlling swing mode for H7105

### Other Changes

- add maintainer message

## v11.3.1 (2025-07-13)

### Notable Changes

- fix eve characteristics for hb 2

## v11.3.0 (2025-07-13)

### Notable Changes

- fix custom plugin config modal styles in ui 5
- fix custom characteristics for hb 2

### Other Changes

- fix permission in release workflow
- improvements to the deprecate workflow

## v11.2.0 (2025-07-12)

### Notable Changes

- support new govee models
  - lights: `H60A4`

### Other Changes

- fix plugin name in release workflow
- add permissions to workflows

## v11.1.0 (2025-07-12)

### Notable Changes

- work-in-progress support for ice-makers
- allow exposing a temperature sensor as a thermostat
- set `strictValidation` to `true` in the config schema file
- support new govee models
  - lights: `H601E` `H6048` `H60A6` `H60B0` `H6630` `H7025` `H7086` `H8022`
  - ice-makers: `H717D` (work-in-progress)

### Other Changes

- github repo maintenance

## v11.0.2 (2025-05-20)

⚠️ This plugin no longer officially supports Node 18. Please update to Node 20 or 22.

### Changed

- enable logging for unknown scene codes for the ice maker

## v11.0.1 (2025-05-18)

### Changed

- downgrade bluetooth packages to fix child bridge restart issues

## v11.0.0 (2025-05-18)

⚠️ This plugin no longer officially supports Node 18. Please update to Node 20 or 22.

### Added

- support light models `H600B` and `H7093`
- support fan model `H7107`

### Changed

- updated dependencies

### Removed

- remove official support for node 18

## v10.19.0 (2025-04-19)

### Added

- add `H5110` to models of thermo sensors (#1087) (@N9PBJ)

### Changed

- updated dependencies

## v10.18.0 (2025-04-13)

### Added

- add support for `H5109` as a thermostat (#1082) (@nrc2358)

### Changed

- updated dependencies

## v10.17.0 (2025-03-22)

### Added

- support light models `H6013` and `H8604`

### Changed

- updated dependencies

### Fixed

- fix hap-nodejs permissions for hb2

## v10.16.0 (2025-02-24)

### Added

- new models
- added support for H6104 status updates from AWS (#1043) (@Lumute)

### Changed

- simplify BLE connections and updates
- updated dependencies

## v10.15.0 (2024-12-09)

### Added

- added new light models

## v10.14.0 (2024-12-08)

### Added 

- add matter ignore list and config opt
  - using an initial (but probably incomplete) list of Matter-enabled models
  - please report any missing models or issues via GitHub

### Changed

- try to allow bluetooth on macs

### Fixed

- plugin config screen issue (undefined methods)

## v10.13.0 (2024-12-08)

### Added

- added models H8072 and H80C4 (#969) (@EricHigdon)
- added recent models

### Changed

- Bump `node` recommended versions to `v18.20.5` or `v20.18.1` or `v22.12.0`

### Fixed

- Fix for H5178 Temp sensor (#870) (@damonaw)

## v10.12.1 (2024-10-15)

### Fixed

- fix `homepage` in `package.json`

## v10.12.0 (2024-10-15)

### Added

- Lights: `H7070` `H70B5`
- Humidifiers (beta): `H7148`

### Changed

- put scene code logging back into debug mode

## v10.11.0 (2024-10-14)

### Added

- Lights: `H6811` `H801B`

## v10.10.0 (2024-10-13)

### Added

- Lights: `H6089` `H6093` `H6097` `H613G` `H615F` `H61B3` `H61B6` `H61E5` `H61F5` `H7037` `H70B4` `H70C5` `H70D1` `H801C`
- Switches: `H5086`
- Purifiers (beta): `H7124` `H7127` `H712C`
- Presence sensor (beta): `H5127`
- Template devices: `H5121` `H5126`

### Changed

- Bump `node` recommended versions to `v18.20.4` or `v20.18.0` or `v22.9.0`
- Updated `eslint` and use new code style

## v10.9.2 (2024-07-15)

### Changed

- Split appliances into different files for more specific features per model

## v10.9.1 (2024-07-13)

### Changed

- Always log new scene codes for appliances
  - this is helpful for development

## v10.9.0 (2024-07-13)

### Added

- Support for light models:
  - `H600D` `H605A` `H6098` `H6640` `H6641`
- Support (beta) for sensor:
  - `H5190`

## v10.8.1 (2024-07-13)

### Changed

- Fixed for `hap-nodejs` v1.0.0
- Updated dependencies
- Bump `node` recommended versions to v18.20.4 or v20.15.1

## v10.8.0 (2024-05-26)

### Added

- Support for light models:
  - `H60A1` `H61D3` `H7038` `H7039` `H7105`
- Support for light models:
  - `H7015`
  - `H7016` (thanks @rusnewman)

### Changed

 - Updated dependencies

## v10.7.1 (2024-05-03)

### Fixed

- Use existing access token on HTTP login

## v10.7.0 (2024-05-02)

### Added

- Support device H6079 (floor lamp) (#775) (@bwitting)

### Fixed

- HTTP connection with leak sensors

## v10.6.0 (2024-04-20)

### Added

- Support for light models:
  - `H6042` `H6043` `H6063` `H607C` `H608D`
  - `H616C` `H616D` `H616E` `H6175` `H61A9`
  - `H61B1` `H7021` `H7052` `H7053` `H705D`
  - `H705E` `H705F` `H7063` `H706B` `H7075`
  - `H70BC` `H805A` `H805B` `H805C`

## vChanged

- Updated LAN supported models based on latest Govee docs
- Bump `node` supported versions to v18.20.2 or v20.12.2

## v10.5.0 (2024-03-28)

### Added

- Allow `H5108` Thermometer (#736) (@BroHammie)
- Add support for `H600A`, `H61B5`, `H61D5`

### Changed

- Bump `node` supported versions to v18.20.0 or v20.12.0
- Updated dependencies

## v10.4.0 (2024-02-06)

### Added

- Support for `H6099` lights
- Add support for H5105 (#727) (@ALPHAy00)
- Add LAN support for `H61BC`, `H70A1`

### Changed

- Bump `node` supported versions to v18.19.0 or v20.11.0
- Updated dependencies

## v10.3.0 (2023-12-30)

### Added

- Support for `H6004`, `H601D`, `H70A1`, `H706A` lights
- Support for `H7173`, `H7175` kettles
- Support for `H7161`, `H7162` diffusers
- Work-in-progress support for `H5198` thermometer sensor(s)

### Changed

- Bump `node` supported versions to v18.19.0 or v20.10.0
- Updated dependencies

## v10.2.0 (2023-11-30)

### Added

- Support for `H606A`, `H6092` and `H706C` lights
- Add LAN support for `H7066` (#655) (@JGtHb)

### Changed

- Bump `node` supported versions to v18.18.2 or v20.10.0

## v10.1.0 (2023-11-19)

### Added

- Support for `H608A`, `H608B`, `H608C` lights (thanks [@twhitson](https://github.com/twhitson)!)
- Support for `H601C`, `H6185`, `H6176`, `H70A1` lights
- Support for heater `H7133`

### Changed

- Updated dependencies

## v10.0.0 (2023-10-24)

### Added

- Support for heater `H713C`
- Support for lights
  - `H6010`, `H601B`, `H6088`, `H60A0`, `H6167`, `H617F`, `H61BA`, `H61BC`, `H61C2`, `H61C5`, `H7066`, `H70C1` and `H70C2`
- Support for air purifier `H7126` (work-in-progress)

### Changed

- Updated dependencies
- Bump `node` supported versions to v18.18.2 or v20.8.1

### Removed

- Support for node 16

## v9.4.2 (2023-08-28)

⚠️ Note this will be the last version of the plugin to support Node 16.
- Node 16 moves to 'end of life' on 2023-09-11 ([more info](https://nodejs.org/en/blog/announcements/nodejs16-eol))
- This is in-line with the Homebridge guidelines on supporting node versions ([more info](https://github.com/homebridge/homebridge/wiki/How-To-Update-Node.js/))
- If you are currently using Node 16, now is a good time to upgrade to Node 18 or 20 (see the link above for more info)

### Changed

- Update dependencies

## v9.4.1 (2023-08-27)

### Changed

- Update `axios` to `v1.5.0`

### Fixed

- `H713A` is not a light it is a header 😅
- Support for `H713B` heater

## v9.4.0 (2023-08-26)

### Added

- Support for:
  - `H5058` leak sensors
  - `H5104` thermo-hygrometer sensor
  - `H6609` gaming lights
  - `H7029` bluetooth lights
  - `H7134` heater
  - `H705C`, `H713A` lights
  - `H7151` dehumidifier

### Fixed

- Do not attempt to control models via LAN when an IP is entered in the config, but the model is not LAN supported

## v9.3.0 (2023-07-29)

### Added

- Support for `H61BE` (+ LAN) and `H7019` bluetooth lights
- Work-in-progress support for `H6602` device

### Changed

- 'no connection method' log entry now includes a link to a wiki page for more info

## v9.2.0 (2023-07-24)

### Added

- Support for heater `H7135`
- Support for humidifier `H7140`
- Support for lights `H7033`

### Changed

- Bump `node` recommended versions to v16.20.1 or v18.17.0 or v20.5.0

### 9.1.0 (2023-06-12)

### Added

- Support for humidifier `H7143`
- Support for lights `H6006` and `H61E0`

### Changed

- Bump `node` supported versions to v16.20.0 or v18.16.0 or **v20.3.0**
- Updated dependencies

### 9.0.2 (2023-05-06)

### Changed

- Bump `node` supported versions to v16.20.0 or v18.16.0 or v20.1.0

### Fixed

- Properly match configured device id to actual device id

## v9.0.1 (2023-05-03)

### Fixed

- Temperature readings for some Govee appliances

## v9.0.0 (2023-04-30)

️Note this release makes breaking changes to scene codes and will require reconfiguring (apologies for changing this again!). This is to:

- make finding scene codes more straightforward and reliable
- allow scene codes to be sent via LAN mode
- allow scene codes to be sent via BLE mode (separate scene code required - see docs)
- bring some consistency to how the plugin handles scenes

See the first section of the updated wiki document for instructions:
- https://github.com/homebridge-plugins/homebridge-govee/wiki/Scene,-Music,-DIY-Modes

### Added

- Support for `H61C3` lights
- Support for `H7102` fan
- LAN mode support for the following devices:
  - `H6078`, `H6168`, `H61A8`, `H61C3`, `H7055`, `H705A`, `H705B`
- Log added scene codes on plugin startup
- Scene codes via LAN mode
- Scene codes via BLE mode
- Option to show a scene code as an extra Home App switch instead of an Eve button
  - This could be useful for Home Assistant or ioBroker users who wish to integrate scenes

### Changed

- ⚠️ Scene codes reverted back to old raw `base64` format
- Bump `node` supported versions to v16.20.0 or v18.16.0 or v20.0.0
- Updated dependencies

## v8.1.2 (2023-04-10)

### Changed

- Remove 'H6052', 'H6110', 'H6141', 'H6143', 'H6144', 'H615A', 'H615B' and 'H615C' from LAN supported
  - These models seem to have been removed from the Govee LAN API supported list

## v8.1.1 (2023-04-05)

### Changed

- Bump `node` recommended versions to v16.20.0 or v18.15.0

### Fixed

- Better logging info about OpenSSL

## v8.1.0 (2023-03-24)

### Added

- Support for fan H7100

### Changed

- Plugin initialisation logging

## v8.0.2 (2023-03-21)

### Fixed

- Plugin config screen fix for scene codes

## v8.0.1 (2023-03-21)

### Fixed

- Plugin config screen fix

## v8.0.0 (2023-03-21)

### Breaking

- ⚠️ Remove API connection method
  - This also removes the need for the `offlineAsOff` config option
- ⚠️ Lists of different AWS command types and brightness scales have been removed and replaces with a user configuration
- ⚠️ Scenes have also changed - please use the Homebridge UI to configure scenes again
  - This change is to (in the future) allow for more customisation of scenes, for example to expose as a switch to allow in Home Assistant
- Remove official support for Node 14
- Remove option to disable plugin - this is now available in the Homebridge UI
- Remove option for debug logging - this will be enabled when using a beta version of the plugin
- Remove individual accessory logging options to simplify the config

### Added

- Support for Kettle device `H7171`

### Changed

- Bump `homebridge` recommended version to v1.6.0 or v2.0.0-beta
- Bump `node` recommended versions to v16.19.1 or v18.14.2
- Updated dependencies

## v7.9.3 (2023-02-26)

### Changed

- Remove JSON logging for all API appliances as no more devices needed

## v7.9.2 (2023-02-26)

### Changed

- Updated dependencies
- Bump `node` recommended versions to v14.21.2 or v16.19.1 or v18.14.2

### Fixed

- AWS commands for H6003, H6009 and H601A

## v7.9.1 (2023-01-28)

### Changed

- For users with old AWS scene codes ending in `||ptReal`, you can now change this to `||raw` and the command should work as before
- For devices with AWS connection (with real-time updates), API polling will be disabled
- Improved AWS connectivity for older models

### Fixed

- AWS commands for H6054

## v7.9.0 (2023-01-20)

### Added

- Configuration items for kettle devices to switch to two custom modes

### Fixed

- Kettle commands
- AWS commands for H615E and H6195

## v7.8.0 (2023-01-12)

**Kettle Users**
Unfortunately this update will break your kettle. This is something I am working on and will hopefully be fixed soon.

### Changed

- General fixes
- Bump `node` recommended versions to v14.21.2 or v16.19.0 or v18.13.0

### Fixed

- AWS control for H6071, H6076, H615C, H61A2, H619B and H6182

### Removed

- AWS connection method polling - it is unnecessary as changes are provided to the plugin in realtime anyway

## v7.7.1 (2022-12-27)

### Changed

- Improvements to Govee Humidifiers (H7141 and H7142)
  - If anyone has a H7143 or H7160 please get in contact!
- Other fixes for purifiers and dehumidifiers

## v7.7.0 (2022-12-25) 🎄

### Added

- Temperature sensor to Govee Kettle (device is still a WIP)
- Added support for Govee Air Quality Monitor H5106 (credit and thanks to [@rmaes4](https://github.com/rmaes4))

### Changed

- Improvements to Govee Air Purifier H7122 (credit and thanks to [@rmaes4](https://github.com/rmaes4))
- Bump `node` recommended versions to v14.21.2 or v16.19.0 or v18.12.1

### Fixed

- Downgrade (and fix) bluetooth package versions
- Updated LAN model list

## v7.6.0 (2022-12-18)

### Added

- Config option to expose a Govee light device as a HomeKit `Switch` accessory

### Changed

- Updated BLE dependencies

### Fixed

- AWS commands for H5082 and H6054
- Avoid Homebridge characteristic warning for `ColourMode`

## v7.5.1 (2022-12-09)

- Maintenance release

## v7.5.0 (2022-12-06)

### Added

- LAN support for models (pending Govee support):
  - `H6051`, `H6059`, `H6073`, `H6109`, `H6142`, `H6154`, `H615B`, `H615C`, `H6160`, `H6182`, `H618F`, `H6195` and `H7020`
- Control appliances (Heaters, Fans, Humidifiers, Dehumidifiers and Purifiers) via BLE when AWS is unavailable
  - Experimental! This is not meant to be a replacement for AWS - more a fallback for the case that AWS is unavailable
- Config option to disable AWS
- BLE will now be enabled by default for all devices
  - BLE can be globally disabled via the config

### Fixed

- AWS commands for H619A

## v7.4.2 (2022-12-04)

### Fixed

- Hide scene logging when device is not switched on
- AWS commands for H6159

## v7.4.1 (2022-12-04)

### Changed

- Eve scene buttons are now stateful, showing the current scene that the device is in

### Fixed

- Fix for systems running OpenSSL v3
- Fixed oscillation command for H7131 and H7132 heaters
- AWS commands for H7020
- BLE commands for H6052 and H6058

## v7.4.0 (2022-12-02)

### Added

- Better handling of custom light scenes
  - Unfortunately all existing scene codes are no longer valid - you will need to recreate your scenes
  - See [wiki page](https://github.com/homebridge-plugins/homebridge-govee/wiki/Scene,-Music,-DIY-Modes) for more info
  - There _may_ be some older models which this method does not work for - if you have one of these, please open an issue

### Fixed

- BLE colour commands for H6053, H6072 and H6199

## v7.3.2 (2021-12-01)

### Changed

- Improved error message for Ubuntu users running a too high version of OpenSSL

### Fixed

- AWS command code logging
- AWS commands for H6052

## v7.3.1 (2022-12-01)

### Fixed

- Some AWS related things

## v7.3.0 (2022-12-01)

### Added

- Configuration section for Govee kettle devices

### Changed

- Log temperature from sensors in fahrenheit too
- Remove `awsDebug` option as impossible to implement for the moment
- Allow for homebridge 2.0 beta

### Fixed

- AWS connection
- AWS commands for H6142 and H615B
- Fix bluetooth status in Homebridge UI for sensors

## v7.2.0 (2022-11-27)

### Added

- Added support for the Govee outlet H5083
- Configuration section for Govee fan devices

### Changed

- **Fan Devices**
  - Rotation speeds reduced to multiples of 11% to allow a new 99% setting to access 'Auto' mode if your device is linked to a sensor
  - Otherwise, 99% will have the same effect as 88% (the highest speed available on the device)
- AWS codes will no longer be logged unless the `awsDebug` option is enabled for a specific device

### Fixed

- Plugin will now correctly enable LAN mode for devices discovered **after** the initial scan, with extra debug logging

## v7.1.9 (2022-11-23)

### Changed

- Added (forgotten) `awsDebug` option for switch devices

### Fixed

- AWS commands for H5080 outlet (for simulations)

## v7.1.8 (2022-11-23)

### Changed

- More improvements to heater devices H7131 and H7132 (fan speed selection mapping to Govee modes)

### Fixed

- AWS commands for H5080 outlet
- AWS fixes for H7050

## v7.1.7 (2022-11-19)

### Changed

- Updated dev dependencies

### Fixed

- AWS fixes for H619C
- Fixes an issue sending colour temperature updates for certain models

## v7.1.6 (2022-11-18)

### Fixed

- Colour control for some bluetooth-only models

## v7.1.5 (2022-11-16)

### Fixed

- AWS commands for H6054
- Bluetooth commands for H6102 - similar models may use these commands, please create an issue if you have a bluetooth model and brightness/colour do not work
  - Thanks to [@bitfl0wer](https://github.com/bitfl0wer) for figuring out the commands

## v7.1.4 (2022-11-15)

### Fixed

- AWS fixes for H6009 (WIP) and H605C

## v7.1.3 (2022-11-13)

### Changed

- Improvements to fan accessories (still a work-in-progress)
- Bump `node` recommended versions to v14.21.1 or v16.18.1 or v18.12.1

### Fixed

- Issue with using improperly saved access token
- AWS fixes for H6009 and H7041

## v7.1.2 (2022-10-31) 🎃

### Changed

- Disable BLE for Mac devices as not supported (by noble)
- Cap out of range colour temperatures from Govee

### Fixed

- AWS control for H6159
- AWS fixes for H6051 and H6056

## v7.1.1 (2022-10-25)

### Fixed

- Properly catch errors when parsing notifications with invalid JSON
- AWS brightness scale for H6182

## v7.1.0 (2022-10-25)

### Added

- Store and use account access token locally if possible to avoid re-authenticating on every restart
  - Should reduce cases of 24-hour account suspensions from logging in too many times
- A `colourSafeMode` setting which will not add `ColorTemperature` to light devices
  - This should help users with old iOS devices in which the`ColorTemperature` cannot be used with `Hue` and `Saturation`

### Changed

- More features to the Govee Heater implementation
- Scene codes will now log only in debug mode
- General refactoring and code improvements
- Plugin will override and use debug logging mode if a beta version is installed

### Fixed

- Improved AWS support for H6182
- An issue parsing incoming API updates for lights
- An issue when brightness was not scaled properly for certain incoming AWS updates

## v7.0.1 (2022-10-22)

- More features to the Govee Heater implementation
- Fixed an issue with incoming AWS updates for accessories not in Homebridge
- Log all scene codes received for a device (for debugging, this is not permanent)

## v7.0.0 (2022-10-20)

### ⚠️ Config Changes

#### New

- `httpRefreshTime`
  - Default `30`, minimum `30`
- `awsRefreshTime`
  - Default `30`, minimum `30`
- `lanDisable`
  - Default `false`
- `bleDisable`
  - Default `false`
- `bleRefreshTime`
  - Default `300`, minimum `60`

#### Changed

- `refreshTime` has been renamed to `apiRefreshTime`
  - Minimum increased from `15` to `30`
- `lanStateUpdateInterval` has been renamed to `lanRefreshTime`
  - Default increased from `5` to `30`, minimum increased from `2` to `10`
- `lanScanInterval`
  - Default increased from `5` to `60`, minimum increased from `2` to `30`
- `controlInterval` has been renamed to `apiBleControlInterval`
  - Unit changed from `milliseconds` to `seconds`
  - Plugin will try to be backward compatible, dividing any existing values >=500 appropriately

### Added

- Support for AWS connection polling
- Support for H5160 3-channel outlet device
- Support for BLE-only thermo-hygrometers (integration of homebridge-plugin-govee plugin)
  - Use [govee-bt-client](https://www.npmjs.com/package/govee-bt-client) to connect to certain Govee sensor models via BLE
- Logout to close Govee session on Homebridge shutdown

### Work in Progress

- Continued improved implementation of Govee Heaters
- Support for H5103 and H5106 temperature/humidity sensors

### Changed

- Plugin no longer sends API command if AWS command was successful
- Plugin no longer requests device state via LAN immediately after sending a command
- Bump `axios` to v1.1.3
- Bump `node` recommended versions to v14.20.1 or v16.18.0 or v18.11.0

### Fixed

- Multiple general fixes
- Fixes H5054 leak sensor status reporting (again)
- Fixes an incorrect error when changing speed of appliances like heaters and humidifiers

## v6.0.4 (2022-10-07)

### Changed

- Small timeout to ignore incoming LAN updates when controlled, workaround for incorrect status updates when controlling via LAN
- Bump `axios` to v1.1.2

## v6.0.3 (2022-10-06)

### Changed

- Use configured `label` for accessory name for LAN-only models

## v6.0.2 (2022-10-06)

### Fixed

- Ignore `offlineAsOff` for LAN-only devices
- Remove scene characteristics from LAN-only devices as unsupported

## v6.0.1 (2022-10-06)

### Fixed

- A couple of small fixes for when using a custom IP address for LAN control

## v6.0.0 (2022-10-05)

### Added

- 🎉 LAN mode! 🎉 (thanks [@alboiuvlad29](https://github.com/alboiuvlad29)!)
  - See [the homebridge-govee wiki](https://github.com/homebridge-plugins/homebridge-govee/wiki/Supported-Devices) for supported devices
  - The plugin will scan your local network for supported Govee lights
  - You can also specify the IP address of your Govee light in the config
  - The plugin will match any discovered devices to your existing accessories from cloud usage
  - Supported LAN controls are on/off, brightness, colour and colour temperature
  - The plugin will initially attempt LAN control, if this fails then it will fall back to cloud control
- **New Devices**
  - Via Govee Developer API v2.0:
    - **Lights**: H61A5, H6078, H604D, H6168, H6601, H70B1, H61A8
    - **Fans:** H7101, H7111
    - **Heaters:** H7130, H7131, H7132
    - **Dehumidifiers:** H7150
    - **Humidifiers:** H7141, H7142, H7160
    - **Purifiers:** H7120, H7121, H7122, H7123
  - Via AWS Connection:
    - **Kettles:** H7170 (ability just to switch on)
  - Via Bluetooth:
    - **Lights:** H617E bluetooth light strip

### Changed

- **Revert:** Bluetooth-only devices no longer need to be configured to explicitly enable bluetooth
- Less bluetooth logging when not in debug mode
- AWS improvements for H615D
- AWS improvements for H7050/H7051 (thanks [@alboiuvlad29](https://github.com/alboiuvlad29)!)
- Correct parameters for `updatePlatformAccessories()`
- Bump `node` recommended versions to v14.20.1 or v16.17.1
- Allow for `node` v18.10.0
- Bump `homebridge` recommended version to v1.5.0
- Bump `axios` to v1.0.0
- Updated dev dependencies

### Fixed

- Fixed H5054 leak sensor status reporting

### Removed

- Removed the `disableAWS` option for lights
  - *This option was implemented when AWS was introduced as a way to disable it for lights that didn't work with it, but now that it's been tested on more lights, it's no longer needed*

## v5.2.0 (2022-06-13)

### Added

- **New Devices** via Govee Developer API v1.8
  - H601A, H6046, H6047, H604C, H6057, H605C, H6065, H610B, H61A3, H61E1, H7055, H705A, H705B, H7065

## v5.1.0 (2022-06-08)

### Added

- **New Devices**
  - H7123 Air Purifier
  - H7160 Humidifier

### Changed

- Bump `node` recommended versions to v14.19.3 or v16.15.1

### Fixed

- A potential issue showing errors in the logs
- AWS improvements for H618E

## v5.0.1 (2022-05-28)

### Changed

- Try BLE-only device connection for 8 seconds and 4 seconds for API/AWS models
- More fixes and refactoring

## v5.0.0 (2022-05-28)

### Potentially Breaking Changes

⚠️ The minimum required version of Homebridge is now v1.4.0
⚠️ The minimum required version of Node is now v14

### Changed

- Device polling based on number of devices and new Govee limitations
- Bluetooth-only devices no longer need to be configured to explicitly enable bluetooth
- Changed to ESM package
- Bump `node` recommended versions to v14.19.3 or v16.15.0

## v4.30.3 (2022-04-10)

### Fixed

- An issue updating colour for certain RGB models

## v4.30.2 (2022-04-03)

### Changed

- Updated dependencies

## v4.30.1 (2022-04-01)

### Changed

- Bump `aws-iot-device-sdk` to v2.2.12
- Improve AWS support for H6008, H604A, H6056 and H6073

## v4.30.0 (2022-03-20)

### Added

- Support new models via Govee API v1.5:
  - H6009, H604A, H604B, H605D, H6066, H6067, H6091, H615E, H6173, H618F, H61A1, H61A2, H61B2, H7031, H7032, H7041, H7042, H7051, H7061, H7062
- Added H6101, H6116 to bluetooth only light strips

### Changed

- Bump `axios` to v0.26.1
- Bump `node` recommended versions to v14.19.1 or v16.14.2

## v4.29.0 (2022-02-27)

### Added

- Added H604A and H613B to bluetooth only light strips

### Changed

- Bump `node` recommended versions to v14.19.0 or v16.14.0
- Bump `axios` to v0.26.0

### Fixed

- Colour support for H613B and H613D via bluetooth, thanks @jbheuschen
- Improved AWS support for H610A, H6144, H6159, H6172, H61A0, H619C and H619E
- Improved AWS support for H6052 thanks @DuckMasterAl

## v4.28.0 (2022-02-02)

### Added

- Initial support for Govee Fans H7101 and H7111
- Heating speed and oscillation support for Govee Heater (via `RotationDirection` feature)

### Changed

- Bump `homebridge` recommended version to v1.4.0
- Bump `axios` to v0.25.0

### Fixed

- Brightness fix for H6050
- Improved AWS support for H6072 and H6141

## v4.27.0 (2022-01-15)

### Added

- Added H6178 and H617A to bluetooth only light strips
- Added lock control and display light control to Govee Purifiers

## vFixed

- Improved AWS support for H6058 and H605B

## v4.26.0 (2022-01-13)

### Added

- Speed control for Govee Purifiers

### Changed

- Plugin startup logs will include the model in the device listing
- Purifier, Heater and Humidifier will no longer debug log (was hard-coded for development)
- Bump `node` recommended versions to v14.18.3 or v16.13.2

### Fixed

- Improved AWS support for H6141
- Incorrectly marking AWS-only devices as command failed when it was in fact sent

## v4.25.0 (2022-01-09)

### Added

- Added two custom scene options called 'Video Mode' for video mode scenes

### Fixed

- Properly display a certain error from `bluetooth-hci-socket`
- Properly throw an error if bluetooth fails and is the only connection method
- Missing RGB data for selecting 5600K colour temperature

## v4.24.0 (2022-01-08)

### Added

- Reinstate support for H6001

### Fixed

- Improved AWS support for H6062

## v4.23.2 (2022-01-07)

### Fixed

- Improved AWS support for H6003, H6054, H6199
- Plugin crash for older versions of Homebridge

## v4.23.1 (2021-01-05)

### Fixed

- Improved AWS support for H619A

## v4.23.0 (2022-01-03)

### Added

- **Logging**
  - Plugin will log if it notices your device supports the `color/rgb` AWS command, asking to let me know on Github

### Fixed

- Colour and colour temperature fixes for the H6086

## v4.22.0 (2021-12-31)

See ⚠️ for potentially-breaking changes.

### Added

- **New Devices**
  - Added H6005 to bluetooth only light strips
  - Added H5071 to thermo-hygrometer devices

### Changed

- Bump `homebridge` recommended version to v1.3.9

### Fixed

- Fixed sending and receiving colour temperature values with `colorwc` AWS command

### Removed

- ⚠️ Remove support for bluetooth-only thermo-hygrometer devices
  - The plugin will log a recommendation to use `homebridge-plugin-govee`

## v4.21.0 (2021-12-30)

### Added

- **New Devices**
  - Added H6196 to bluetooth only light strips
- **Logging**
  - Plugin will log if it notices your device supports the `colorwc` AWS command, asking to let me know on Github

### Changed

- Improved support for colour temperature for devices that support `colorwc` AWS command
- Plugin will log HAPNodeJS version on startup

## v4.20.3 (2021-12-29)

### Fixed

- Use `colorwc` AWS command for H6059 and H6143 for colour

## v4.20.2 (2021-12-26)

### Fixed

- Hide error stack info for more known warnings on plugin startup

## v4.20.1 (2021-12-24)

### Fixed

- Sending colour updates via BLE was sometimes incorrectly marked as not supported
- A `Disabling HTTP client as server is busy` message
- AWS brightness fix for H6059

## v4.20.0 (2021-12-21)

### Added

- **New Devices**
  - Added H613E to bluetooth only light strips
  - Added H5174 to thermo-hygrometer devices (although not properly supported since BLE-only)
- **Simulations**
  - Expose an outlet device as a `Heater` or `Cooler` accessory type, using the current temperature value from another Govee, eWeLink or Meross sensor (eWeLink and Meross sensors will not work with HOOBS)
  - Current temperature values from sensors will be cached in the homebridge storage directory to allow my other plugins to create `Heater` and `Cooler` accessories with the temperature values

### Changed

- Some config options rearranged for easier access
- Only use the (promise) queue for API updates, ie, don't use the queue for AWS and BLE updates

## v4.19.0 (2021-12-08)

### Added

- **New Devices**
  - On/Off capability for Govee Purifiers H7121 and H7122
  - Support for Govee Humidifier H7142
  - Added H6055, H6114, H6145, H6146, H7010, H7001, H7002, H7011, H7015, H7016, H7023, H7024 and H7090 to bluetooth only light strips
- **Simulations**
  - Expose a single switch as an `Audio Receiver`, `Set Top Box`, `Streaming Stick`, `Tap/Faucet`, or `Valve` HomeKit accessory type

### Changed

- In debug mode, the plugin will log all bluetooth devices discovered when trying to control a light
  - This can help identify whether bluetooth is working and to find the address of a light strip if the plugin cannot automatically determine it
- Bump `homebridge` recommended version to v1.3.8
- Bump `node` recommended versions to v14.18.2 or v16.13.1

### Fixed

- Avoid repeated logging for state changes of certain accessories
- Properly remove ignored accessories from the Homebridge cache

## v4.18.0 (2021-11-18)

### Added

- **New Devices**
  - Added H613D to bluetooth only light strips
  - Added H5177 to thermo-hygrometer devices
  - Added H605B, H6087, H6172, H619B, H619D, H619Z, H610A, H6059, H7028, H6198 and H6049 to API enabled models
  - Added H61A0 and H7060 to API enabled models and removed from BLE-only models

### Fixed

- AWS brightness fix for H6003, H6008 and H6062
- AWS colour fix for H6003

## v4.17.0 (2021-11-03)

### Added

- **New Devices**
  - Added H5100 to thermo-hygrometer devices
  - Added H617C to bluetooth only light strips
  - Govee Heater H7130 partial implementation
  - Govee Humidifier H7141 partial implementation

### Changed

- Configuration text label from `username` to `email` for clarification
- Revert back from `@homebridge/noble` to `@abandonware/noble`

## v4.16.0 (2021-10-31)

### Added

- **New Devices**
  - Added H613A to bluetooth only light strips
  - Added H613C to bluetooth only light strips
  - Added H61A0 to bluetooth only light strips
- **Logging**
  - AWS account topic and device topics will now be redacted from the Homebridge log

### Changed

- Bump `node` recommended versions to v14.18.1 or v16.13.0
- Bump `axios` to v0.24.0

## v4.15.0 (2021-10-20)

### Added

- **New Devices**
  - Added H5102 to temperature/humidity sensors

### Changed

- Some small changes to Fakegato debug logging

## v4.14.0 (2021-10-16)

### Added

- **New Devices**
  - Added H5074 to temperature/humidity sensors
  - Added H613C to bluetooth only light strips

### Changed

- Recommended node versions bumped to v14.18.1 or v16.11.1
- Recommended Homebridge bumped to v1.3.5
- Bump `axios` to v0.23.0

### Fixed

- H6072 brightness and colour commands don't work with AWS

## v4.13.1 (2021-10-03)

### Changed

- Updated bluetooth dependencies

## v4.13.0 (2021-10-03)

### Added

- **New Devices**
  - Added H6170 to bluetooth only light strips

### Changed

- Bump `axios` to v0.22.0

## v4.12.3 (2021-09-30)

### Changed

- Recommended node versions bumped to v14.18.0 or v16.10.0

## v4.12.2 (2021-09-25)

### Fixed

- 'Segmented' scenes not being added correctly

## v4.12.1 (2021-09-25)

### Changed

- Use `@homebridge/noble` repo to fix noble `EALREADY` crash

## v4.12.0 (2021-09-21)

### Added

- Added four more custom scene options called 'Segmented' for segmented light scenes
- Added the option to use an AWS code using the `bulb` AWS command property

## v4.11.0 (2021-09-14)

### Added

- **New Devices**
  - Added `H5082` to dual outlet devices
- New `offlineAsOff` setting to show offline devices as OFF in HomeKit

### Fixed

- Don't throw error when **only** AWS update is used
- Disable colour commands via AWS/BLE for `H6199` as seems not supported

## v4.10.0 (2021-09-09)

### Added

- **New Devices**
  - Added `H5053` to temperature/humidity sensors supported list

### Changed

- `configureAccessory` function simplified to reduce chance of accessory cache retrieval failing
- Bump `axios` to v0.21.4

## v4.9.0 (2021-09-05)

### Added

- **New Devices**
  - Added `H6147` to bluetooth-only supported list

### Changed

- Recommended node version bumped to v14.17.6
- Bump `axios` to v0.21.3

## v4.8.0 (2021-08-30)

### Added

- Added `H5072` to not-supported list

### Changed

- Remove `node-machine-id` in favour of generating a client id based on Govee username
- AWS client id is now unique per device

## v4.7.0 (2021-08-26)

### Added

- **New Devices**
  - Added `H6102` to bluetooth-only supported list

## v4.6.0 (2021-08-22)

### Added

- **New Devices**
  - Added `H6179` to bluetooth-only supported list

## v4.5.0 (2021-08-16)

### Added

- **New Devices**
  - Added `H6138` to bluetooth-only supported list
  - Added `H6001` to not-supported list (model must use undocumented bluetooth commands)

### Changed

- **Unsupported Devices**
  - Plugin will remove existing accessories whose model is unsupported
- **Platform Versions**
  - Recommended node version bumped to v14.17.5

### Fixed

- More specific-case logging when device updates fail (eg not displaying reverting to API if not unsupported API model)
- Plugin will ignore incoming AWS updates when controlling colour temperature as can sometimes incorrectly disable adaptive lighting
- Attempt to fix a situation when `node-machine-id` fails to obtain the machine uuid
- Attempt to fix a situation when the plugin would crash Homebridge in a loop if running on a non-macOS platform with no bluetooth module

## v4.4.1 (2021-08-10)

### Fixed

- Removed H6144 from 'scale brightness' list, fixes [#99](https://github.com/homebridge-plugins/homebridge-govee/issues/99)

## v4.4.0 (2021-08-09)

### Added

- **New Devices**
  - Added `H5051` to temp/humidity sensor supported list
  - Added new API models: `H7050` `H6051` `H6056` `H6061` `H6058` `H6073` `H6076` `H619A` `H619C` `H618A` `H618C` `H6008` `H6071` `H6075` `H614A` `H614B` `H614E` `H618E` `H619E`

## v4.3.0 (2021-08-05)

### Added

- **New Devices**
  - Added `H5101` to temp/humidity sensor supported list

### Changed

- **AWS Codes**
  - ⚠️ The format of the code that the plugin needs has changed
    - You will need to re-obtain your AWS codes using the same method as before and save them into the configuration

### Fixed

- Fixes an issue preventing outlet devices from initialising

## v4.2.0 (2021-08-04)

### Added

- **New Devices**
  - Added `H6126` to bluetooth-only supported list

### Fixed

- Fixes an issue where AWS was not being enabled for non-configured light strips

## v4.1.0 (2021-08-04)

### Added

- **Govee Lights**
  - Support for two more custom scene codes and two mode custom diy mode codes
- **New Devices**
  - Added `H6125` to bluetooth-only supported list

### Fixed

- **Logging**
  - Certain common errors made easier to read
  - Stringify new device objects so they appear in HOOBS log

## v4.0.2 (2021-07-30)

### Changed

- A log warning for certain models which use a different data format for scenes

### Fixed

- Adaptive Lighting will now be turned off when using the Govee app to use a scene for these certain models

## v4.0.1 (2021-07-29)

### Fixed

- An issue where custom scenes weren't visible in Eve app

## v4.0.0 (2021-07-29)

### Added

- **New Devices**
  - Added `H6127` to the bluetooth only model list
  - Added `H6171` to the bluetooth only model list
- **Configuration**
  - Plugin will now check for duplicate device ID entries in the config and ignore them

### Changed

- ⚠️ **Platform Versions**

  - Recommended node version bumped to v14.17.4
  - Recommended homebridge version bumped to v1.3.4

- ⚠️ **AWS Control**
  - AWS connection is now **enabled** by default for Govee Lights that support this mode
    - If for any reason you want to disable this then there is a new 'Disable AWS Control' setting

### Fixed

- Older models may supply device id in a format without colons and in lowercase (plugin reformats)
- Use device ble address that Govee sometimes supplies rather than calculating from existing device id
- Removed `H6141` from bluetooth only model list as is in fact wifi too

### Removed

- 'Experimental' labels have been removed from AWS control, BLE control and scene mode settings
  - Whilst maybe not perfect(!), a lot of users have had success with both connection methods

## v3.8.0 (2021-07-27)

### Added

- `H6053` and `H6141` light models to bluetooth-only supported list
- Optionally use a base64 encoded version of your Govee password in the configuration

## v3.7.0 (2021-07-22)

### Added

- **New Devices**
  - Support for the H5075 Thermo-Hygrometer via wifi connection
    - Readings may not be reliable. Recommended to use homebridge-plugin-govee to connect over bluetooth.
- **Govee Lights**
  - Added support for colour temperature control over AWS connection
  - Plugin will apply 'ignore timeout' for incoming API updates if incoming update received over AWS

### Changed

- **Govee Lights**

  - Plugin now uses a fix list of kelvin to RGB calculations (not a formula) which are the values that Govee uses
  - Reduced 'ignore timeout' from 2 minutes to 1 minute as Govee API reaction times seem to have improved

## v3.6.0 (2021-07-20)

### Added

- **Experimental AWS Control**
  - This release includes a new connection method for certain Govee Light models - AWS control - which can improve response times when controlling lights (AWS control is a real-time persistent connection)
  - As with the bluetooth connection, this is still experimental and will only be enabled if explicitly enabled in the plugin settings
  - You can check whether your model supports this connection method in the Homebridge plugin settings UI on the 'My Devices' tab
  - The different connection methods work with each other so it is possible to enable both AWS and bluetooth control for your lights
- **Scenes/Music/DIY Modes**
  - If you Govee Lights support AWS or bluetooth connection, you can use the plugin settings and the Eve app to setup HomeKit scenes for your Govee scenes, music mode and DIY modes that you have created in the Govee app. Check the wiki for more information.
- **New Devices**
  - Support for the H5179 Thermo-Hygrometer via wifi connection
  - Experimental support for the H5054 Leak Sensor via wifi connection
  - The plugin will now log extra information for devices that are not currently supported to be included in a Github issue to see whether support can be enabled for more models in the future

### Changed

- A bluetooth connection will no longer disconnect and reconnect to the same lights if the connection still exists from a previous update
- Certain bluetooth (noble) warnings will now only appear in the log when the plugin is in debug mode

### Fixed

- A number of bugs/problems concerning the bluetooth packages and connection
- An issue preventing Govee Outlets from initialising into Homebridge

## v3.5.1 (2021-07-14)

### Changed

- Bluetooth device disconnection log message only shown in debug mode

### Fixed

- A bug preventing accessories being added to Homebridge
- A characteristic warning when an out of range brightness is received from Govee

## v3.5.0 (2021-07-14)

### Added

- Support for AWS control of certain devices
- Structure for supporting Govee leak sensors

### Changed

- Continued bluetooth control changes

### Fixed

- An issue where bluetooth control wasn't adhering to the configuration

## v3.4.4 (2021-07-13)

## v3.4.3 (2021-07-13)

## v3.4.2 (2021-07-13)

### Changed

- Continued refactoring and testing of bluetooth implementation

## v3.4.1 (2021-07-12)

### Changed

- Try sending colour temperature over bluetooth for models with cold/warm leds
- Small changes to logging, makes it clearer when updates are sent/received over bluetooth or cloud

### Fixed

- An issue where brightness would be repeatedly logged if the received value is more than `100`

## v3.4.0 (2021-07-12)

### Added

- Support for Bluetooth control for power/brightness/colour for supported devices
  - Extra packages may need to be installed on your system - [see wiki](https://github.com/homebridge-plugins/homebridge-govee/wiki/Bluetooth-Control)
  - Enter your Govee username and password in the config
  - Create an entry for your light in the 'Light Devices' section and check 'Enable Bluetooth Control'

### Changed

- **Homebridge UI**
  - `label` field now appears first in the device configuration sections
  - A device can now be ignored/removed from Homebridge by the `ignoreDevice` setting in the device configuration sections

### Removed

- `ignoredDevices` configuration option (see alternate way of ignore a device above)

## v3.3.2 (2021-07-08)

### Changed

- Revert node version bump to v14.17.3 (back to v14.17.2)

## v3.3.1 (2021-07-07)

## vFixed

- Brightness issue for H6054

## v3.3.0 (2021-07-06)

### Added

- **Govee Outlets**
  - `showAs` setting to expose Govee outlet devices as a `Switch` or `AirPurifier` accessory in HomeKit
- **Govee Lights**
  - Remove Adaptive Lighting feature from a device by setting the `adaptiveLightingShift` to `-1`
- **Accessory Logging**
  - `overrideLogging` setting per device type (to replace the removed `overrideDisabledLogging`), which can be set to (and will override the global device logging and debug logging settings):
    - `"default"` to follow the global device update and debug logging setting for this accessory (default if setting not set)
    - `"standard"` to enable device update logging but disable debug logging for this accessory
    - `"debug"` to enable device update and debug logging for this accessory
    - `"disable"` to disable device update and debug logging for this accessory

### Changed

- ⚠️ Govee outlet devices (currently exposed as a `Switch`) will now be exposed as an `Outlet` by default
- Light devices will now turn on to the previous brightness (not 100%) when turning on after setting brightness to 0%
- More interactive Homebridge UI - device configuration will expand once device ID entered
- Small changes to the startup logging
- Recommended node version bump to v14.17.3

### Removed

- `overrideDisabledLogging` setting for each accessory type

## v3.2.4 (2021-06-06)

### Changed

- Switch list of 'models to not scale brightness' to a list of 'models **to** scale brightness'
- Use `standard-prettier` code formatting
- Recommended node version bump to v14.17.0

## v3.2.3 (2021-05-10)

### Changed

- Round kelvin value sent to Govee to nearest 100
- Skip Adaptive Lighting update if kelvin value is same as previous update
- Show light as off if brightness set to 0%

## v3.2.2 (2021-05-10)

### Removed

- Removed `language` config option

## v3.2.1 (2021-05-10)

### Removed

- Removed `forceUpdates` config option - this is now hard-coded to `true`

## v3.2.0 (2021-05-10)

### Added

- Support for new outlet devices:
  - `H5080`
- Support for new RGB devices:
  - `H6062` `H6072`
  - `H611A` `H611B` `H611C` `H611Z` `H6121` `H614C` `H614D` `H615A` `H615B` `H615C` `H615D` `H6154`
  - `H7006` `H7007` `H7008` `H7012` `H7013` `H7020`
- Use minimum and maximum kelvin reported per devices for models that support this
- Show minimum and maximum kelvin values reported by device in plugin-ui

### Changed

- Catch polling '400' error separately and only show in logs when in debug mode
- Reduce 'No Response' timeout to 2 seconds
- Ensure user is using at least Homebridge v1.3.0

### Fixed

- Brightness fix for H6052
- Update the correct corresponding characteristic after the 'No Response' timeout

## v3.1.4 (2021-05-04)

### Changed

- Accessory 'identify' function will now add an entry to the log
- Backend refactoring, function and variable name changes

### Removed

- Removal of device 'retrievable' and 'controllable' status as they seem to serve no purpose

## v3.1.3 (2021-04-24)

### Changed

- Use `colorTem` for colour temperature updates for devices that support this command
  - This will use the white LEDs on devices that have them
- Include a link in the 'device offline' log message for further details of this issue

### Fixed

- Fixes a brightness issue with the H6143 model

## v3.1.2 (2021-04-16)

### Changed

- Recover accessories from the cache using the UUID
- Update wiki links in the Homebridge plugin-ui

### Fixed

- Fix characteristic NaN warning for `LastActivation`

## v3.1.1 (2021-04-12)

### Changed

- Updated plugin-ui 'Support' page links to match GitHub readme file

## v3.1.0 (2021-04-07)

### Added

- `forceUpdates` configuration option for force-sending device updates even if Govee is reporting your devices as offline

### Changed

- Updated README to reflect minimum supported Homebridge/HOOBS and Node versions
- Updated recommended Node to v14.16.1

### Removed

- Removed development code for scene support

## v3.0.0 (2021-04-03)

### Requirements

- **Homebridge Users**

  - This plugin has a minimum requirement of Homebridge v1.3.3

- **HOOBS Users**
  - This plugin has a minimum requirement of HOOBS v3.3.4

### Changed

- Use the new `.onSet` methods available in Homebridge v1.3
- Plugin will report 'offline' devices with a 'No Response' message in HomeKit apps when controlled (and this status will be reverted after 5 seconds)

## v2.14.2 (2021-03-22)

### Changed

- Updated plugin ui to use reported `online` status for the 'Cloud Status' instead of the reported `controllable` status

## v2.14.1 (2021-03-21)

### Fixed

- Fixes an issue with online/offline status as certain devices seem to report status as a boolean (not as a string)

## v2.14.0 (2021-03-21)

### Added

- Device online/offline status logging to make it clearer if a device is connected to wifi

### Changed

- **Light devices** will now send on/off commands **after** brightness and colour ([#56](https://github.com/homebridge-plugins/homebridge-govee/issues/56))
- More welcome messages
- Updated `plugin-ui-utils` dependency

## v2.13.2 (2021-03-17)

### Changed

- Modified config schema to show titles/descriptions for non Homebridge UI users

## v2.13.1 (2021-03-14)

### Changed

- Adaptive Lighting now requires Homebridge 1.3 release

## v2.13.0 (2021-03-01)

### Added

- A `label` setting per device group which has no effect except to help identify the device when editing the configuration
- Show a red/green icon in the Homebridge plugin-ui to show device reachability
- Plugin will automatically retry HTTP connection on startup in the event of certain error codes
- **In Development**
  - A configuration option to expose four non-working scenes per light device
  - The idea of this is to experiment with how scenes could work if Govee enable this functionality through the API
  - The scene buttons that appear have **no** effect except logging what should happen

### Changed

- Less strict threshold for determining a 'significant' colour change for disabling Adaptive Lighting
- Show a more user friendly log message on timeout error from Govee
- 502 and timeout errors will be hidden from the log if one has already been received during the previous minute
- Updated minimum Node to v14.16.0

## v2.12.2 (2021-02-17)

### Changed

- In debug mode, the plugin will log each device's customised options when initialised

## v2.12.1 (2021-02-17)

### Changed

- Raised minimum Homebridge beta required for Adaptive Lighting to 1.3.0-beta.58

## v2.12.0 (2021-02-13)

### Added

- A configurable minimum brightness step per Govee light bulb/strip
- The ability to explicitly enable device logging _per_ device if you have `disableDeviceLogging` set to `true`

### Changed

- Show a more user friendly log message on 502 error from Govee
- Stop subsequent warning messages if a device fails to initialise
- Changes to colour conversion:
  - Lighter colours appear brighter
  - Solid red is now easier to obtain via the Home app

## v2.11.2 (2021-02-11)

### Changed

- Suitable range for `adaptiveLightingShift` added to description
- Link to 'Uninstall' wiki page in the plugin-ui
- Updated minimum Homebridge to v1.1.7
- Fakegato library formatting and simplification

### Removed

- Removed concurrency limit from http queue as throttling is based on the interval and cap

## v2.11.1 (2021-02-10)

### Changed

- Updated minimum node to v14.15.5

### Fixed

- Fixes an issue when initialising switch devices

## v2.11.0 (2021-02-09)

### Added

- 'Light Devices' config section where you can define settings per device, starting with:
  - New `adaptiveLightingShift` option to offset the Adaptive Lighting values to make the light appear warmer
- Eve history service for Govee Wi-Fi switches

### Changed

- User inputted Govee device IDs will now be parsed more thoroughly

### Fixed

- Fixed a bug when trying to select a different device in the Homebridge plugin-ui

## v2.10.1 (2021-02-08)

### Changed

- Improvements to colour temperature conversion

### Fixed

- Fixed a bug where Adaptive Lighting would not be disabled if the colour was changed from the Govee app
- Hide the `Config entry [plugin_map] is unused and can be removed` notice for HOOBS users

## v2.10.0 (2021-02-08)

### Added

- Configuration setting `controlInterval` to change the 7500ms delay introduced in v2.9.0
  - This setting is visible in the Homebridge plugin UI screen under 'Optional Settings'
  - The default value for this setting will be 500ms but if you experience connectivity issues I would suggest increasing this number (by multiples of 500) until you find a value which works well for you

### Changed

- Error stack will be hidden when the disabled plugin message appears in the log
- More colour conversation formula changes

### Fixed

- Brightness fix for the H6003

## v2.9.0 (2021-02-06)

### Added

- This release hopes to bring more reliability when using HomeKit scenes and device groupings, by using:
  - A queueing system for device updates (HTTP requests) to replace the random delays
  - Delays between HTTP requests are set to 7.5 seconds which seems to work reliably
  - The refresh interval for device sync will skip whilst device updates are being sent
- Configuration checks to highlight any unnecessary or incorrectly formatted settings you have
- Link to 'Configuration' wiki page in the plugin-ui

### Changed

- ⚠️ `ignoredDevices` configuration option is now an array not a string
- If a device's current status cannot be retrieved then the log message will only be displayed in debug mode
- Colour conversation formula changes
- Error messages refactored to show the most useful information
- [Backend] Major code refactoring
- [Backend] Code comments

## v2.8.4 (2021-01-29)

### Changed

- More consistent and clearer error logging
- Minor code refactors
- Updated plugin-ui-utils dep and use new method to get cached accessories

### Fixed

- H6109 brightness fix

## v2.8.3 (2021-01-24)

### Fixed

- H6195 brightness fix

## v2.8.2 (2021-01-24)

### Changed

- Backend - better handling of errors

## v2.8.1 (2021-01-21)

### Changed

- Minimum Homebridge beta needed for Adaptive Lighting bumped to beta-46.

## v2.8.0 (2021-01-18)

### Changed

- Plugin will log incoming device updates in `debug` mode
  - For standard usage I would recommend to have plugin `debug` mode set to OFF/FALSE, as this change will add an update to your log every X seconds depending on your refresh interval (which is 15 seconds by default)

### Fixed

- Brightness fix for `H7022` model

## v2.7.3 (2021-01-14)

### Changed

- Expose H5001, H5081 and H7014 as switches (not lightbulbs)
- Ensures brightness value is in [0, 100]

## v2.7.1 (2021-01-13)

### Changed

- Created CHANGELOG.md

### Fixed

- Brightness fix for H6188

## v2.7.0 (2021-01-12)

### New

- New configuration option `disableDeviceLogging` to stop device state changes being logged

### Changed

- Improved validation checks and formatting for user inputs
- Changes to startup log messages
- Backend code changes

### Removed

- Removal of maximum value for `number` types on plugin settings screen
