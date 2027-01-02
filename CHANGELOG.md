# Changelog

## [1.0.0-beta.258](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.257...cli/v1.0.0-beta.258) (2027-01-02)


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.24 ([#1338](https://github.com/astrale-os/cli/issues/1338)) ([8e696a2](https://github.com/astrale-os/cli/commit/8e696a274f3f64a86faa62871bd71b63ff2bbfd3))


### Performance Improvements

* **connection:** ask for the root token first, and open root sessions for Studio ([#1336](https://github.com/astrale-os/cli/issues/1336)) ([b89372f](https://github.com/astrale-os/cli/commit/b89372f2f39cd26ba16bae60bcb4947c2638cace))

## [1.0.0-beta.257](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.256...cli/v1.0.0-beta.257) (2027-01-02)


### ⚠ BREAKING CHANGES

* **connection:** replace instance root import with --root ([#1335](https://github.com/astrale-os/cli/issues/1335))

### Features

* **connection:** replace instance root import with --root ([#1335](https://github.com/astrale-os/cli/issues/1335)) ([724c0f8](https://github.com/astrale-os/cli/commit/724c0f896ae4769fb5c9b674ee5ae1c7bb4397a4))
* **skills:** design applications made for phones ([#1271](https://github.com/astrale-os/cli/issues/1271)) ([85230a2](https://github.com/astrale-os/cli/commit/85230a204a1c37b28c183d3a420a99f7f5f64ae5))


### Bug Fixes

* **commands:** let admin use select a bookmark ([#1334](https://github.com/astrale-os/cli/issues/1334)) ([0f47e2a](https://github.com/astrale-os/cli/commit/0f47e2ae1eae6f58e0553eec78de8d587078fdc3))
* **skills:** ask which agents get the skills right after a macOS install ([#1332](https://github.com/astrale-os/cli/issues/1332)) ([14163f1](https://github.com/astrale-os/cli/commit/14163f1e8a09bcc4763f826291624914cfacc6f0))

## [1.0.0-beta.256](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.255...cli/v1.0.0-beta.256) (2026-12-31)


### Bug Fixes

* **lib:** never remember an audience the sign-in was refused ([#1330](https://github.com/astrale-os/cli/issues/1330)) ([e8d397e](https://github.com/astrale-os/cli/commit/e8d397e14635f4c80a3e76db68791ef038536ce1))

## [1.0.0-beta.255](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.254...cli/v1.0.0-beta.255) (2026-12-31)


### Bug Fixes

* **commands:** list and open the Views of Admin as the person, not as its Domain ([#1327](https://github.com/astrale-os/cli/issues/1327)) ([86387a2](https://github.com/astrale-os/cli/commit/86387a292674bcc9afa49041b71e593846b06991))

## [1.0.0-beta.254](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.253...cli/v1.0.0-beta.254) (2026-12-31)


### Features

* **instance:** accept a root identity whose name is not its key's fingerprint ([#1326](https://github.com/astrale-os/cli/issues/1326)) ([53c3ba4](https://github.com/astrale-os/cli/commit/53c3ba48c7ee02f67a317802dc17dc0d84795b16))


### Bug Fixes

* **identity:** make new keys ES384 unless another algorithm is asked for ([#1324](https://github.com/astrale-os/cli/issues/1324)) ([32d9d01](https://github.com/astrale-os/cli/commit/32d9d013ece52643ec41abed4ffd91ccf6d35db8))

## [1.0.0-beta.253](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.252...cli/v1.0.0-beta.253) (2026-12-31)


### ⚠ BREAKING CHANGES

* **lib:** stop refreshing sessions of the retired WorkOS application ([#1322](https://github.com/astrale-os/cli/issues/1322))

### Features

* **auth:** sign in the account asked for, and keep each name's account ([#1313](https://github.com/astrale-os/cli/issues/1313)) ([a7661d0](https://github.com/astrale-os/cli/commit/a7661d05687dbfc7bb1295e2f6a3f88213298644))
* **lib:** stop refreshing sessions of the retired WorkOS application ([#1322](https://github.com/astrale-os/cli/issues/1322)) ([680a021](https://github.com/astrale-os/cli/commit/680a02147b97701502681a1764083ad30c373e98))


### Bug Fixes

* **instance:** name the domain when an Instance that records no slug is refused ([#1320](https://github.com/astrale-os/cli/issues/1320)) ([5af3e68](https://github.com/astrale-os/cli/commit/5af3e683a13f2906c0a2d947a2513e3fad556633))
* **skills:** say who owns a Service and who may use it ([#1319](https://github.com/astrale-os/cli/issues/1319)) ([4ab294a](https://github.com/astrale-os/cli/commit/4ab294a649d584c66a4a4cb96aef2453317ed8a8))

## [1.0.0-beta.252](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.251...cli/v1.0.0-beta.252) (2026-12-30)


### ⚠ BREAKING CHANGES

* **instance:** refuse a slug where an instance's domain is expected ([#1317](https://github.com/astrale-os/cli/issues/1317))

### Features

* **instance:** refuse a slug where an instance's domain is expected ([#1317](https://github.com/astrale-os/cli/issues/1317)) ([e90e3b3](https://github.com/astrale-os/cli/commit/e90e3b3f60a57a03893d22e2b704d63209ffe2e4))

## [1.0.0-beta.251](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.250...cli/v1.0.0-beta.251) (2026-12-30)


### Bug Fixes

* **deps:** run on SDK 0.6.0-beta.142 and embed Studio 0.1.0-beta.23 ([#1314](https://github.com/astrale-os/cli/issues/1314)) ([0cc1d51](https://github.com/astrale-os/cli/commit/0cc1d5166c696c35c918f0c57b40bbe8b336e33a))

## [1.0.0-beta.250](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.249...cli/v1.0.0-beta.250) (2026-12-30)


### Features

* **commands:** list the Hosts with the release each one runs ([#1308](https://github.com/astrale-os/cli/issues/1308)) ([d71fee1](https://github.com/astrale-os/cli/commit/d71fee1fca2cfc710312f82ac23516964ec51d30))
* **commands:** read the registry as the person when an instance Root installs ([#1310](https://github.com/astrale-os/cli/issues/1310)) ([78c0a3f](https://github.com/astrale-os/cli/commit/78c0a3fa3ad214855290e7f35bbc8b1513b1ca34))


### Bug Fixes

* **skills:** align the skills and docs with the current Studio, Services and SDK ([#1311](https://github.com/astrale-os/cli/issues/1311)) ([675536c](https://github.com/astrale-os/cli/commit/675536c17a931719c9ebe8e916118143542b25c8))

## [1.0.0-beta.249](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.248...cli/v1.0.0-beta.249) (2026-12-30)


### Bug Fixes

* **commands:** bound the wait for stdin of a call without input by --timeout ([#1304](https://github.com/astrale-os/cli/issues/1304)) ([7eb4446](https://github.com/astrale-os/cli/commit/7eb444656ae497ad6251cdce08a715a1d551f8f3))

## [1.0.0-beta.248](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.247...cli/v1.0.0-beta.248) (2026-12-30)


### Bug Fixes

* **connection:** leave a slow upload time before its credential runs short ([#1303](https://github.com/astrale-os/cli/issues/1303)) ([59bec8e](https://github.com/astrale-os/cli/commit/59bec8ee6929b2616af10c3c295504f1879f8983))

## [1.0.0-beta.247](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.246...cli/v1.0.0-beta.247) (2026-12-30)


### Bug Fixes

* **commands:** say that no instance answers at an unknown domain ([#1301](https://github.com/astrale-os/cli/issues/1301)) ([5a63053](https://github.com/astrale-os/cli/commit/5a63053a3e50dfdc6b66a84f56bd598191812560))

## [1.0.0-beta.246](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.245...cli/v1.0.0-beta.246) (2026-12-30)


### Features

* **commands:** name an instance by its full domain ([#1298](https://github.com/astrale-os/cli/issues/1298)) ([53d7f45](https://github.com/astrale-os/cli/commit/53d7f459842033a461ee4d82dbccb859058a59a9))


### Bug Fixes

* **repo:** try again once when a removed app's remembered credential is refused ([#1299](https://github.com/astrale-os/cli/issues/1299)) ([a7d7e14](https://github.com/astrale-os/cli/commit/a7d7e14ff47adfa5b89197ce405fdc22d274bbde))

## [1.0.0-beta.245](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.244...cli/v1.0.0-beta.245) (2026-12-30)


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.22 ([#1296](https://github.com/astrale-os/cli/issues/1296)) ([c15509e](https://github.com/astrale-os/cli/commit/c15509e5454072a3590fdeeefd2603e8d743e74d))

## [1.0.0-beta.244](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.243...cli/v1.0.0-beta.244) (2026-12-30)


### Bug Fixes

* **repo:** find a repository when only one Repositories app is installed ([#1294](https://github.com/astrale-os/cli/issues/1294)) ([2cf04f1](https://github.com/astrale-os/cli/commit/2cf04f1fab4f44d7e849d95b989545cafee70693))

## [1.0.0-beta.243](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.242...cli/v1.0.0-beta.243) (2026-12-29)


### Features

* **commands:** ask whether an install would be accepted, with --dry-run ([#1285](https://github.com/astrale-os/cli/issues/1285)) ([21e3abf](https://github.com/astrale-os/cli/commit/21e3abf6c92f5641dbff40e67ddf7d7cd5178359))
* **issue:** read your reports under both names of the Issues Domain ([#1291](https://github.com/astrale-os/cli/issues/1291)) ([d59ba62](https://github.com/astrale-os/cli/commit/d59ba623c0be47957be56c7979cf78c42ea7da38))
* **repo:** find a repository under both names of the Repositories app ([#1287](https://github.com/astrale-os/cli/issues/1287)) ([ce6b267](https://github.com/astrale-os/cli/commit/ce6b267db69c669955bfd61eac9d01c52d4f5d04))


### Bug Fixes

* **skills:** close who learns that an Employee or a Team exists ([#1292](https://github.com/astrale-os/cli/issues/1292)) ([6da1898](https://github.com/astrale-os/cli/commit/6da1898cada39abed29a9c90d3b7f4a7b1d09fed))

## [1.0.0-beta.242](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.241...cli/v1.0.0-beta.242) (2026-12-29)


### Bug Fixes

* **repo:** name who decides when a GitHub repository refuses git ([#1284](https://github.com/astrale-os/cli/issues/1284)) ([a918311](https://github.com/astrale-os/cli/commit/a918311b64734944ee8a4cf42dea20df24e89949))
* **studio:** embed Studio 0.1.0-beta.19 ([#1288](https://github.com/astrale-os/cli/issues/1288)) ([015036f](https://github.com/astrale-os/cli/commit/015036f163a08d7eb2bf68e0ddb4cac2e8da4320))

## [1.0.0-beta.241](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.240...cli/v1.0.0-beta.241) (2026-12-28)


### ⚠ BREAKING CHANGES

* **studio:** embed the Studio without an agent ([#1282](https://github.com/astrale-os/cli/issues/1282))

### Features

* **studio:** embed the Studio without an agent ([#1282](https://github.com/astrale-os/cli/issues/1282)) ([2019d80](https://github.com/astrale-os/cli/commit/2019d8049c03bf17500b98b33dffce938c8522b6))


### Bug Fixes

* **commands:** say when nothing was sent, and give no advice that is false ([#1281](https://github.com/astrale-os/cli/issues/1281)) ([325c13c](https://github.com/astrale-os/cli/commit/325c13cf483693101dd80b23dc04c8bc12c9bcb9))

## [1.0.0-beta.240](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.239...cli/v1.0.0-beta.240) (2026-12-28)


### Features

* **licenses:** carry and print the notices of everything the executable includes ([#1277](https://github.com/astrale-os/cli/issues/1277)) ([04a97c4](https://github.com/astrale-os/cli/commit/04a97c4185d53638b46198f7c0a4bf4374896e37))


### Bug Fixes

* **commands:** keep what Admin says when it refuses an origin or a change ([#1279](https://github.com/astrale-os/cli/issues/1279)) ([1d9a5be](https://github.com/astrale-os/cli/commit/1d9a5beb643b0f15d745ae5658dd149ab1e229b5))
* **commands:** never send again a call an application may have run ([#1273](https://github.com/astrale-os/cli/issues/1273)) ([4008c97](https://github.com/astrale-os/cli/commit/4008c97cc81b93bde63af72b4777e085c5d1be91))
* **deps:** run on SDK 0.6.0-beta.133 and embed Studio 0.1.0-beta.17 ([#1280](https://github.com/astrale-os/cli/issues/1280)) ([becde65](https://github.com/astrale-os/cli/commit/becde6503de4962ffe04f53f0f4f853c9deeb93d))
* offer the beta SDK releases to a project that follows beta ([#1265](https://github.com/astrale-os/cli/issues/1265)) ([0ee781f](https://github.com/astrale-os/cli/commit/0ee781f8d3c351877b1cf976e28a6b1a5a60e138))
* **skills:** say what makes a Domain app start fast ([#1266](https://github.com/astrale-os/cli/issues/1266)) ([eb3a9dc](https://github.com/astrale-os/cli/commit/eb3a9dc973cb887958d221870cd8af554efab5f4))
* **skills:** say who may claim and publish an origin ([#1276](https://github.com/astrale-os/cli/issues/1276)) ([af438ff](https://github.com/astrale-os/cli/commit/af438ff52e4897d6dc278e39419306351c72ca9f))

## [1.0.0-beta.239](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.238...cli/v1.0.0-beta.239) (2026-12-25)


### Bug Fixes

* **commands:** bound the wait of an install and say only what is known of its end ([#1275](https://github.com/astrale-os/cli/issues/1275)) ([67c27b6](https://github.com/astrale-os/cli/commit/67c27b6fc4ae0f80b3603b7ed816b4b4b8980b4c))
* **commands:** say of an install only what the Kernel proves ([#1269](https://github.com/astrale-os/cli/issues/1269)) ([1c65707](https://github.com/astrale-os/cli/commit/1c65707f79066c6f17a33985290ef1d16bb60422))

## [1.0.0-beta.238](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.237...cli/v1.0.0-beta.238) (2026-12-25)


### Features

* **commands:** lister les instances par leur joli nom et leur alias ([#1267](https://github.com/astrale-os/cli/issues/1267)) ([33ec106](https://github.com/astrale-os/cli/commit/33ec10649cce4eed153d277f9c16e4267216fbf2))

## [1.0.0-beta.237](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.236...cli/v1.0.0-beta.237) (2026-12-24)


### Bug Fixes

* **lib:** ask the instance again when its organization lookup was missed ([#1260](https://github.com/astrale-os/cli/issues/1260)) ([4d1f88b](https://github.com/astrale-os/cli/commit/4d1f88b91223ee9816b991c95d1ece8499e35802))
* **lib:** find an instance by its permanent address and in the account of --as ([#1263](https://github.com/astrale-os/cli/issues/1263)) ([92d1670](https://github.com/astrale-os/cli/commit/92d16704faf5be5424fb6f4e24e64d7dc456b6c4))
* **lib:** name a deployment addressed by version ([#1264](https://github.com/astrale-os/cli/issues/1264)) ([8d589ae](https://github.com/astrale-os/cli/commit/8d589aeabd68f591b0aee8e33eec57ee2408bd6f))

## [1.0.0-beta.236](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.235...cli/v1.0.0-beta.236) (2026-12-24)


### Features

* **studio:** let an app show the cloud Studio with --embedded --ui cloud ([#1256](https://github.com/astrale-os/cli/issues/1256)) ([75bdf69](https://github.com/astrale-os/cli/commit/75bdf692ee619b9811b81222daaa2741a836daa3))


### Bug Fixes

* **ci:** compile the binary without .env or bunfig.toml autoload ([#1112](https://github.com/astrale-os/cli/issues/1112)) ([9d1a61c](https://github.com/astrale-os/cli/commit/9d1a61c96145e325f0fa848edddee27943004d6a))
* **lib:** keep the public WorkOS IdP in the published binary ([#1113](https://github.com/astrale-os/cli/issues/1113)) ([911de72](https://github.com/astrale-os/cli/commit/911de720e79f49c7d9fd403c641ee337a9ff99f4))
* **lib:** never write the git helper into an application bundle ([#1259](https://github.com/astrale-os/cli/issues/1259)) ([418f795](https://github.com/astrale-os/cli/commit/418f7952e6e3392d23df8f58ec35343903e41b69))

## [1.0.0-beta.235](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.234...cli/v1.0.0-beta.235) (2026-12-24)


### Bug Fixes

* point to the Console at console.astrale.ai ([#1253](https://github.com/astrale-os/cli/issues/1253)) ([67081aa](https://github.com/astrale-os/cli/commit/67081aa19e363647b933fcd4d70776a13fbb147b))

## [1.0.0-beta.234](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.233...cli/v1.0.0-beta.234) (2026-12-24)


### Bug Fixes

* **connection:** reach an instance by a chosen name or a customer's domain ([#1254](https://github.com/astrale-os/cli/issues/1254)) ([67f5c64](https://github.com/astrale-os/cli/commit/67f5c64e43ce4eb199580675acb554eadad47667))

## [1.0.0-beta.233](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.232...cli/v1.0.0-beta.233) (2026-12-24)


### Bug Fixes

* **skills:** align the astrale-domain references with the SDK and Kernel ([#1248](https://github.com/astrale-os/cli/issues/1248)) ([33d7d89](https://github.com/astrale-os/cli/commit/33d7d89a76c638c175f1c66e81fc876259d37097))
* **skills:** match the Shell package to the instance and deploy with --as ([#1252](https://github.com/astrale-os/cli/issues/1252)) ([caed961](https://github.com/astrale-os/cli/commit/caed961d6a6b2aea8e749ea1f5760e61a8ed4ece))
* **skills:** remove the guides for Shells before Roles ([#1250](https://github.com/astrale-os/cli/issues/1250)) ([8ffac59](https://github.com/astrale-os/cli/commit/8ffac59d1bf991946dfc91fec9b20fce8a518973))

## [1.0.0-beta.232](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.231...cli/v1.0.0-beta.232) (2026-12-23)


### Features

* **instance:** name the Organization of a new instance ([#1246](https://github.com/astrale-os/cli/issues/1246)) ([18eeb38](https://github.com/astrale-os/cli/commit/18eeb3801d7c12ae0decdc58674978c120bced68))


### Bug Fixes

* **instance:** reach an instance addressed under astrale.cloud ([#1243](https://github.com/astrale-os/cli/issues/1243)) ([a8c0d0f](https://github.com/astrale-os/cli/commit/a8c0d0fa30cff340c4d4ac1e433ca0eafc0b2084))
* **skills:** align the CLI docs, specs and skills with the current code ([#1242](https://github.com/astrale-os/cli/issues/1242)) ([6056f6f](https://github.com/astrale-os/cli/commit/6056f6f8fdae33e261d4d59d456ded94c47c624c))

## [1.0.0-beta.231](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.230...cli/v1.0.0-beta.231) (2026-12-23)


### ⚠ BREAKING CHANGES

* **commands:** remove astrale ui request ([#1238](https://github.com/astrale-os/cli/issues/1238))

* **commands:** remove astrale ui request ([#1238](https://github.com/astrale-os/cli/issues/1238)) ([616108d](https://github.com/astrale-os/cli/commit/616108d20031b496863e33aa32ecf30813d17c70))


### Features

* read only Query v7, in the CLI and both Studios, and in fewer calls ([#1241](https://github.com/astrale-os/cli/issues/1241)) ([5c7e76e](https://github.com/astrale-os/cli/commit/5c7e76e8c2d55ea3ae15e3cbf928bf87ef03c75c))
* **skills:** say how to write a fast Query ([#1236](https://github.com/astrale-os/cli/issues/1236)) ([a5c0930](https://github.com/astrale-os/cli/commit/a5c0930c6f834d5d927c8a7714ca7c30d6e5143d))


### Bug Fixes

* **commands:** stay silent on the Admin when a machine names its account ([#1239](https://github.com/astrale-os/cli/issues/1239)) ([9cad5e0](https://github.com/astrale-os/cli/commit/9cad5e0ca3fbebe725d8a7fd37178929fbe497a2))
* **skills:** key a domain's own source of truth on the kernel issuer ([#1240](https://github.com/astrale-os/cli/issues/1240)) ([5a673af](https://github.com/astrale-os/cli/commit/5a673afd7cf49b315a7d901e8d5fe03b325844ca))


### Performance Improvements

* **domain:** read every Publication of a listing in one Query ([#1235](https://github.com/astrale-os/cli/issues/1235)) ([bd3c038](https://github.com/astrale-os/cli/commit/bd3c03896cce1e045692d464b22ba2d9bfb0ebc0))

## [1.0.0-beta.230](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.229...cli/v1.0.0-beta.230) (2026-12-23)


### Features

* **studio:** astrale studio opens the folder in the cloud Studio's interface, keep the local one as studio legacy ([#1230](https://github.com/astrale-os/cli/issues/1230)) ([c4911e4](https://github.com/astrale-os/cli/commit/c4911e40ddbdc92f706cac4a4bdc00f785dd780e))


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.14 ([#1233](https://github.com/astrale-os/cli/issues/1233)) ([7723a96](https://github.com/astrale-os/cli/commit/7723a967d92b70a11e9dfba86ed965982d2894cc))

## [1.0.0-beta.229](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.228...cli/v1.0.0-beta.229) (2026-12-23)


### Bug Fixes

* **skills:** a refusal during maintenance exits 1, not 75 ([#1226](https://github.com/astrale-os/cli/issues/1226)) ([07b5ad0](https://github.com/astrale-os/cli/commit/07b5ad09c8fa379f5a9546c91269ec17c9c5df2f))

## [1.0.0-beta.228](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.227...cli/v1.0.0-beta.228) (2026-12-22)


### Bug Fixes

* **view:** do not say a Domain has no View when the account may not see it ([#1227](https://github.com/astrale-os/cli/issues/1227)) ([e587258](https://github.com/astrale-os/cli/commit/e587258c0b7789f161ee271b060d577d83b080a9))

## [1.0.0-beta.227](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.226...cli/v1.0.0-beta.227) (2026-12-22)


### Bug Fixes

* **view:** tell an agent why Chrome cannot start in its sandbox ([#1224](https://github.com/astrale-os/cli/issues/1224)) ([055dd80](https://github.com/astrale-os/cli/commit/055dd802c80f2da2c946effe58e6445b0d1ef192))

## [1.0.0-beta.226](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.225...cli/v1.0.0-beta.226) (2026-12-22)


### ⚠ BREAKING CHANGES

* **commands:** read the graph with a Query v7 document only ([#1222](https://github.com/astrale-os/cli/issues/1222))

### Features

* **commands:** read the graph with a Query v7 document only ([#1222](https://github.com/astrale-os/cli/issues/1222)) ([478231c](https://github.com/astrale-os/cli/commit/478231c7209405afbfe3e0b03fdfdca978865826))

## [1.0.0-beta.225](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.224...cli/v1.0.0-beta.225) (2026-12-22)


### Features

* **commands:** refuse a sign-in from another account, and name the account git uses ([#1219](https://github.com/astrale-os/cli/issues/1219)) ([a2a1c15](https://github.com/astrale-os/cli/commit/a2a1c159b00a379fc3287a54df16577379dfc3d7))

## [1.0.0-beta.224](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.223...cli/v1.0.0-beta.224) (2026-12-22)


### Features

* **cli:** suggest [@id](https://github.com/id) when a Path misses its prefix ([#1212](https://github.com/astrale-os/cli/issues/1212)) ([e12929a](https://github.com/astrale-os/cli/commit/e12929a46a0573046a30f225a6ee690f859a5978))


### Bug Fixes

* **deps:** run on SDK 0.6.0-beta.117 and embed Studio 0.1.0-beta.13 ([#1218](https://github.com/astrale-os/cli/issues/1218)) ([0da7c82](https://github.com/astrale-os/cli/commit/0da7c8249086a1d0c4a8e3f48e8e58f426ea9363))
* **skills:** the scaffold carries zod and an example Class ([#1215](https://github.com/astrale-os/cli/issues/1215)) ([27c11b0](https://github.com/astrale-os/cli/commit/27c11b094b830bdef76629a3c6fd899f533272c6))
* **ui:** let ui init and add install with CI set ([#1214](https://github.com/astrale-os/cli/issues/1214)) ([1266913](https://github.com/astrale-os/cli/commit/12669137a58cca010f286c6b28d65c0d13e696ef))

## [1.0.0-beta.223](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.222...cli/v1.0.0-beta.223) (2026-12-22)


### Features

* **query:** read with Query v7 by default, with --where, --count and linked Edges ([#1206](https://github.com/astrale-os/cli/issues/1206)) ([2b3d762](https://github.com/astrale-os/cli/commit/2b3d7625f862888b069d706d8cb7cd0642f324ad))


### Bug Fixes

* **deps:** run on SDK 0.6.0-beta.116 and embed Studio 0.1.0-beta.12 ([#1208](https://github.com/astrale-os/cli/issues/1208)) ([5dd35d6](https://github.com/astrale-os/cli/commit/5dd35d60b2ca28110e8ad2864a84989168a198fe))

## [1.0.0-beta.222](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.221...cli/v1.0.0-beta.222) (2026-12-22)


### Features

* **skills:** check the signed-in account before starting an app ([#1204](https://github.com/astrale-os/cli/issues/1204)) ([ae1df38](https://github.com/astrale-os/cli/commit/ae1df3828b01e3bf7d2e438833f959a5c6e9ec69))


### Bug Fixes

* **deps:** move to TypeScript 7.1 and the latest mature dependencies ([#1201](https://github.com/astrale-os/cli/issues/1201)) ([af9579b](https://github.com/astrale-os/cli/commit/af9579b51474d7f0cd320b387262b0e14060660e))

## [1.0.0-beta.221](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.220...cli/v1.0.0-beta.221) (2026-12-21)


### Bug Fixes

* **skills:** scaffold with @astrale-os/create-astrale-domain ([#1198](https://github.com/astrale-os/cli/issues/1198)) ([f47ea88](https://github.com/astrale-os/cli/commit/f47ea8830f48e5208d852fe0b281fbad4eadca0f))

## [1.0.0-beta.220](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.219...cli/v1.0.0-beta.220) (2026-12-20)


### Bug Fixes

* **skills:** warm the pnpm store during setup and retire in the background ([#1196](https://github.com/astrale-os/cli/issues/1196)) ([976f645](https://github.com/astrale-os/cli/commit/976f645a1f59d99aff5ee1df5cc2c5835c22f800))

## [1.0.0-beta.219](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.218...cli/v1.0.0-beta.219) (2026-12-20)


### Bug Fixes

* **commands:** show the sizes of a change refused as an Instance too large ([#1191](https://github.com/astrale-os/cli/issues/1191)) ([af426bc](https://github.com/astrale-os/cli/commit/af426bc17d290ea93562aff75cf403c53feafbcb))
* **skills:** fifth first-app test, Studio cloud (D1-D14) ([#1195](https://github.com/astrale-os/cli/issues/1195)) ([15829dc](https://github.com/astrale-os/cli/commit/15829dc6406b566e16763e600ec34e7236cbfcc4))

## [1.0.0-beta.218](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.217...cli/v1.0.0-beta.218) (2026-12-20)


### Bug Fixes

* **skills:** Codex test fixes (C1-C9) ([#1192](https://github.com/astrale-os/cli/issues/1192)) ([84a08d3](https://github.com/astrale-os/cli/commit/84a08d3e969233a33165f8c3bd0d244b9765f7f5))

## [1.0.0-beta.217](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.216...cli/v1.0.0-beta.217) (2026-12-19)


### Bug Fixes

* **skills:** Shell Schema package and schema/constants/ (I1, I2) ([#1189](https://github.com/astrale-os/cli/issues/1189)) ([6683c24](https://github.com/astrale-os/cli/commit/6683c24942c183b14f8977cca5a166dca3272431))

## [1.0.0-beta.216](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.215...cli/v1.0.0-beta.216) (2026-12-19)


### Bug Fixes

* **skills:** second first-app test (H2-H8) ([#1187](https://github.com/astrale-os/cli/issues/1187)) ([05f6769](https://github.com/astrale-os/cli/commit/05f6769ffda3e395e7bc62afc107f8209deae6bb))

## [1.0.0-beta.215](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.214...cli/v1.0.0-beta.215) (2026-12-19)


### Bug Fixes

* **skills:** l'agent soigne l'icône du Domain ([#1185](https://github.com/astrale-os/cli/issues/1185)) ([c13610e](https://github.com/astrale-os/cli/commit/c13610ed2b4237c3d971412d1024250fa868ea74))

## [1.0.0-beta.214](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.213...cli/v1.0.0-beta.214) (2026-12-19)


### Bug Fixes

* **deps:** read the Domains the current scaffold builds ([#1184](https://github.com/astrale-os/cli/issues/1184)) ([540d3e9](https://github.com/astrale-os/cli/commit/540d3e9f7445d3d7954de7352213f243b025ee24))
* **skills:** close the frictions of a fresh agent's first app ([#1180](https://github.com/astrale-os/cli/issues/1180)) ([9e60361](https://github.com/astrale-os/cli/commit/9e6036104880bfe8fefd60e5f90ace6de55d0d74))
* **skills:** make a fresh agent's first app a delight, with a real icon ([#1183](https://github.com/astrale-os/cli/issues/1183)) ([8b2a8d1](https://github.com/astrale-os/cli/commit/8b2a8d15b43e69476b44e6a0dba8c408dbb26db8))

## [1.0.0-beta.213](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.212...cli/v1.0.0-beta.213) (2026-12-19)


### Bug Fixes

* **skills:** guide agents through the frictions of a first app ([#1177](https://github.com/astrale-os/cli/issues/1177)) ([cdbcd0d](https://github.com/astrale-os/cli/commit/cdbcd0d92b477e28e357e196d9e4507de6624b6d))

## [1.0.0-beta.212](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.211...cli/v1.0.0-beta.212) (2026-12-19)


### Bug Fixes

* **connection:** --url accepts the address the browser shows ([#1176](https://github.com/astrale-os/cli/issues/1176)) ([225722a](https://github.com/astrale-os/cli/commit/225722a4417497966c87902b0b38d748061c2f26))
* **git-remote:** clone from the Repositories app at repositories.astrale.ai ([#1174](https://github.com/astrale-os/cli/issues/1174)) ([a3ab67b](https://github.com/astrale-os/cli/commit/a3ab67b951bd7948f689cfc86b87541933bc674b))

## [1.0.0-beta.211](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.210...cli/v1.0.0-beta.211) (2026-12-19)


### Bug Fixes

* **ci:** lint and format with Bun 1.5 ([#1172](https://github.com/astrale-os/cli/issues/1172)) ([bcfaa7f](https://github.com/astrale-os/cli/commit/bcfaa7fbd6d887dad55faba7d9546d790c055108))

## [1.0.0-beta.210](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.209...cli/v1.0.0-beta.210) (2026-12-19)


### Bug Fixes

* **commands:** correct refusal cause sentences, and read a cause for installs alone ([#1169](https://github.com/astrale-os/cli/issues/1169)) ([ffac2d3](https://github.com/astrale-os/cli/commit/ffac2d37166dae0dced9492b757cea325652489e))

## [1.0.0-beta.209](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.208...cli/v1.0.0-beta.209) (2026-12-19)


### Bug Fixes

* **git-remote:** answer git when a streamed exchange arrives ([#1167](https://github.com/astrale-os/cli/issues/1167)) ([a348366](https://github.com/astrale-os/cli/commit/a3483668024070d3a184d4863e78e00fe8809dc6))

## [1.0.0-beta.208](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.207...cli/v1.0.0-beta.208) (2026-12-19)


### Performance Improvements

* **ci:** build the CLI ahead of time with Bun 1.5 ([#1165](https://github.com/astrale-os/cli/issues/1165)) ([64307b1](https://github.com/astrale-os/cli/commit/64307b1ef8bce732415c15003412b9d8fb9ea81d))

## [1.0.0-beta.207](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.206...cli/v1.0.0-beta.207) (2026-12-19)


### Features

* **lib:** send the CLI version on every request ([#1163](https://github.com/astrale-os/cli/issues/1163)) ([cb61c21](https://github.com/astrale-os/cli/commit/cb61c2125e7bb1fae44e08498a349fd0d5c0e9d3))

## [1.0.0-beta.206](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.205...cli/v1.0.0-beta.206) (2026-12-18)


### Bug Fixes

* **git-remote:** say when an instance has no Repositories app ([#1161](https://github.com/astrale-os/cli/issues/1161)) ([42eb5a1](https://github.com/astrale-os/cli/commit/42eb5a1cfba8bab6ec9f13074795cf7d9e9469ba))
* make the quickstart work for an agent on a fresh machine ([#1159](https://github.com/astrale-os/cli/issues/1159)) ([e0f36ac](https://github.com/astrale-os/cli/commit/e0f36ac792a999aa37cfa5ceb9228039862a0955))
* **startup:** ask about skill maintenance at most once a day ([#1162](https://github.com/astrale-os/cli/issues/1162)) ([281d53b](https://github.com/astrale-os/cli/commit/281d53b26a361cb38addf047e702d956426d7e6c))

## [1.0.0-beta.205](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.204...cli/v1.0.0-beta.205) (2026-12-18)


### Features

* git-remote-astrale, astrale repo clone and the astrale-quickstart skill ([#1155](https://github.com/astrale-os/cli/issues/1155)) ([c9b3561](https://github.com/astrale-os/cli/commit/c9b356124ad3767d0e33c206fc955054f4393c63))


### Bug Fixes

* **lib:** let Ctrl-C cancel the sign-in wait ([#1158](https://github.com/astrale-os/cli/issues/1158)) ([09e0147](https://github.com/astrale-os/cli/commit/09e0147774ac0430c63499128e5066451de0af54))

## [1.0.0-beta.204](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.203...cli/v1.0.0-beta.204) (2026-12-18)


### Bug Fixes

* **commands:** word a refused install by the cause the Kernel states ([#1154](https://github.com/astrale-os/cli/issues/1154)) ([d846f85](https://github.com/astrale-os/cli/commit/d846f85b9681e24510153e5e439c12cab613fb86))
* **skills:** map a refused guard by its name, not by the code alone ([#1152](https://github.com/astrale-os/cli/issues/1152)) ([ecb46cb](https://github.com/astrale-os/cli/commit/ecb46cb5941845170ae04db4fe04f3b6563027fa))


### Performance Improvements

* **commands:** start a command without loading the others or the Kernel Schema ([#1156](https://github.com/astrale-os/cli/issues/1156)) ([ab850ee](https://github.com/astrale-os/cli/commit/ab850ee6ac73bb9b1fefeb4eb15bfa871db5af9e))

## [1.0.0-beta.203](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.202...cli/v1.0.0-beta.203) (2026-12-17)


### Bug Fixes

* **skills:** correct the runs of a removed callable and the refusal of a rebuilt Mutation ([#1150](https://github.com/astrale-os/cli/issues/1150)) ([1520541](https://github.com/astrale-os/cli/commit/1520541833deb9ce816783539d5229da349a0eed))

## [1.0.0-beta.202](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.201...cli/v1.0.0-beta.202) (2026-12-17)


### Bug Fixes

* **skills:** say that a durable Step can act for the run's caller ([#1148](https://github.com/astrale-os/cli/issues/1148)) ([e512181](https://github.com/astrale-os/cli/commit/e5121810edaf8b4ae433b9e1d56cdea638254a9a))

## [1.0.0-beta.201](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.200...cli/v1.0.0-beta.201) (2026-12-17)


### Bug Fixes

* **skills:** name every error of a Mutation that may have committed ([#1147](https://github.com/astrale-os/cli/issues/1147)) ([c55ccdf](https://github.com/astrale-os/cli/commit/c55ccdf9a7fcdc4e66bf7a76d0d8aeab880c4a2f))
* **skills:** say that a write of unknown outcome is thrown past reject ([#1145](https://github.com/astrale-os/cli/issues/1145)) ([15bbdfb](https://github.com/astrale-os/cli/commit/15bbdfb80bbf392aab099b1646c26386df79270d))

## [1.0.0-beta.200](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.199...cli/v1.0.0-beta.200) (2026-12-17)


### Bug Fixes

* **commands:** say what to do when the Kernel refuses Schedule.create ([#1143](https://github.com/astrale-os/cli/issues/1143)) ([839f72a](https://github.com/astrale-os/cli/commit/839f72ab256a325879eeef0f771f13623b4a15fa))
* **commands:** send an install or uninstall of unknown outcome again under its own operation ([#1142](https://github.com/astrale-os/cli/issues/1142)) ([ae63e45](https://github.com/astrale-os/cli/commit/ae63e452351f5f8274c3b3f90d42dc53d5af888e))
* **skills:** give a Domain the Role, not a scope, to call Schedule.create ([#1144](https://github.com/astrale-os/cli/issues/1144)) ([a34e006](https://github.com/astrale-os/cli/commit/a34e006fe8105d5600959c6129e6339ced094bdd))
* **skills:** state the Policy depth budgets the Kernel applies ([#1140](https://github.com/astrale-os/cli/issues/1140)) ([5b1bd9f](https://github.com/astrale-os/cli/commit/5b1bd9fa8e400adc10519416350abf40a9ec1eb8))

## [1.0.0-beta.199](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.198...cli/v1.0.0-beta.199) (2026-12-16)


### Bug Fixes

* **commands:** say why a schema change was refused, and advise only from its stated cause ([#1139](https://github.com/astrale-os/cli/issues/1139)) ([1886b27](https://github.com/astrale-os/cli/commit/1886b274e7044bf991e0e1b116a829143efbd2aa))
* **skills:** a list row shows what it is; its actions come on hover or in an Edit mode ([#1137](https://github.com/astrale-os/cli/issues/1137)) ([62a145e](https://github.com/astrale-os/cli/commit/62a145e80c524f8b60ae22b5b3a51e21c3f02710))
* **skills:** declare moments, days and durations with the Kernel time kinds ([#1135](https://github.com/astrale-os/cli/issues/1135)) ([c949362](https://github.com/astrale-os/cli/commit/c9493621eb0dd78642df5328dcb2e66d03197a17))
* **skills:** declare time in a Zod object with instant(), date() and duration() ([#1138](https://github.com/astrale-os/cli/issues/1138)) ([21bcc42](https://github.com/astrale-os/cli/commit/21bcc4258c2a6c12d5f3a0927ac10f2b2704fc1a))

## [1.0.0-beta.198](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.197...cli/v1.0.0-beta.198) (2026-12-14)


### Features

* **lib:** sign in with the CLI's own WorkOS application ([#1131](https://github.com/astrale-os/cli/issues/1131)) ([0d4bd3f](https://github.com/astrale-os/cli/commit/0d4bd3f9cecce34476890dd1fa429468520339e0))

## [1.0.0-beta.197](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.196...cli/v1.0.0-beta.197) (2026-12-14)


### Features

* **commands:** show which SDK version built each Domain deployment ([#1127](https://github.com/astrale-os/cli/issues/1127)) ([28347e8](https://github.com/astrale-os/cli/commit/28347e8a31d0646d3da8a83e42f505e4bbd25023))


### Bug Fixes

* **lib:** read a Domain's Views from their Nodes, not through View.resolve ([#1110](https://github.com/astrale-os/cli/issues/1110)) ([03346ad](https://github.com/astrale-os/cli/commit/03346ad11b13a93310dc9ca288e3cf8432124197))

## [1.0.0-beta.196](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.195...cli/v1.0.0-beta.196) (2026-12-11)


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.9 ([#1125](https://github.com/astrale-os/cli/issues/1125)) ([17aba86](https://github.com/astrale-os/cli/commit/17aba868430c843b345eba93b56e40aed52260c5))

## [1.0.0-beta.195](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.194...cli/v1.0.0-beta.195) (2026-12-11)


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.8 ([#1122](https://github.com/astrale-os/cli/issues/1122)) ([0dc0467](https://github.com/astrale-os/cli/commit/0dc04674409768cc6607bb78337f2c9325123090))

## [1.0.0-beta.194](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.193...cli/v1.0.0-beta.194) (2026-12-11)


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.7 ([#1120](https://github.com/astrale-os/cli/issues/1120)) ([1b4d950](https://github.com/astrale-os/cli/commit/1b4d9508e35d64a6ce9858ddb9d4641ea27c6e0e))

## [1.0.0-beta.193](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.192...cli/v1.0.0-beta.193) (2026-12-11)


### Bug Fixes

* **studio:** embed Studio 0.1.0-beta.6 ([#1118](https://github.com/astrale-os/cli/issues/1118)) ([1e88c3a](https://github.com/astrale-os/cli/commit/1e88c3ab6145b78675b34d2d188c753aa995c2ef))

## [1.0.0-beta.192](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.191...cli/v1.0.0-beta.192) (2026-12-10)


### Bug Fixes

* **deps:** move to SDK 0.6.0-beta.92 and Studio 0.1.0-beta.3 ([#1114](https://github.com/astrale-os/cli/issues/1114)) ([846bd9c](https://github.com/astrale-os/cli/commit/846bd9c19c0c0bac0a77463609fd957f0f57b362))
* **studio:** --dev runs a Studio checkout linked in as the package, and survives reloads ([#1107](https://github.com/astrale-os/cli/issues/1107)) ([e27abd8](https://github.com/astrale-os/cli/commit/e27abd8d2f6b6337b09660c8c57947a7c36197e1))
* **studio:** embed Studio 0.1.0-beta.4 ([#1115](https://github.com/astrale-os/cli/issues/1115)) ([44a8686](https://github.com/astrale-os/cli/commit/44a8686d495f62caf15f4c69716aca63dfeb9946))
* **studio:** embed Studio 0.1.0-beta.5 ([#1117](https://github.com/astrale-os/cli/issues/1117)) ([b091823](https://github.com/astrale-os/cli/commit/b0918231d46686900e26b3e6f2a9948387412aa2))

## [1.0.0-beta.191](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.190...cli/v1.0.0-beta.191) (2026-12-09)


### Bug Fixes

* **studio:** resolve shared packages with the bundler, not Bun.resolveSync ([#1104](https://github.com/astrale-os/cli/issues/1104)) ([609e816](https://github.com/astrale-os/cli/commit/609e8160fd03924443f8af40f62898f5d18dfbf5))

## [1.0.0-beta.190](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.189...cli/v1.0.0-beta.190) (2026-12-09)


### Features

* **commands:** link to a place in the Studio with --at ([#1072](https://github.com/astrale-os/cli/issues/1072)) ([1edfa01](https://github.com/astrale-os/cli/commit/1edfa0134f9e3974339e3722647f27b8f99d7605))
* **commands:** logs reads on from a cursor alone and ends a refused one plainly (SDK beta.89) ([#1083](https://github.com/astrale-os/cli/issues/1083)) ([2e1c574](https://github.com/astrale-os/cli/commit/2e1c574143584c241d325bd39fc3f4f9b07bac86))
* **commands:** start a Studio in the background, list and stop it ([#1066](https://github.com/astrale-os/cli/issues/1066)) ([0f4c345](https://github.com/astrale-os/cli/commit/0f4c345ade349668a9c412b1758f9ce82719f17f))
* **commands:** studio status says what each Studio shows, Build or Live, and what is behind ([#1068](https://github.com/astrale-os/cli/issues/1068)) ([479da58](https://github.com/astrale-os/cli/commit/479da5835de63b77e866ba3aa3c1928671b0319b))
* post-quantum crypto agility (ML-DSA-87 keys, hybrid ML-KEM root transfer) ([#1071](https://github.com/astrale-os/cli/issues/1071)) ([3682d1e](https://github.com/astrale-os/cli/commit/3682d1ef4518bfb5a85511a9866dffd61675685c))
* **studio:** Build reads no data: no Data level, datasets or Scenarios outside Live ([#1091](https://github.com/astrale-os/cli/issues/1091)) ([2ed7de8](https://github.com/astrale-os/cli/commit/2ed7de85f56de1ad1193f173e312022767e2e9ca))
* **studio:** draw a View's calls in the Views' hue in Behavior ([#1087](https://github.com/astrale-os/cli/issues/1087)) ([48f6b73](https://github.com/astrale-os/cli/commit/48f6b73db84ee86c18591455f571f7ba071935fb))
* **studio:** name Rules &gt; Roles by what they mean, open scopes, and list Globals ([#1085](https://github.com/astrale-os/cli/issues/1085)) ([30b3f6a](https://github.com/astrale-os/cli/commit/30b3f6af3b4af9054a203ebda29667dbb3a84353))
* **studio:** the index says how far it is, and how long the rest takes once it can tell ([#1090](https://github.com/astrale-os/cli/issues/1090)) ([656efaa](https://github.com/astrale-os/cli/commit/656efaacac197dbb2e4ce516a7cef84abea64a81))


### Bug Fixes

* **commands:** leave re-sends to the Kernel Client and wait out maintenance only on reads ([#1089](https://github.com/astrale-os/cli/issues/1089)) ([e516741](https://github.com/astrale-os/cli/commit/e516741720fffce63a448ac04d1c8c6e10d7eac9))
* **studio:** a Domain's bundle key and watcher cover every file it is read from ([#1070](https://github.com/astrale-os/cli/issues/1070)) ([2361319](https://github.com/astrale-os/cli/commit/236131943e3b9e141f3897062494cc2ab7e40ad2))
* **studio:** an install that ended stays ended when the click's reply lands late ([#1102](https://github.com/astrale-os/cli/issues/1102)) ([1901eb7](https://github.com/astrale-os/cli/commit/1901eb788ac8ac948f0538c4e9cddd31b2bef0e8))
* **studio:** read no instance outside Live ([#1084](https://github.com/astrale-os/cli/issues/1084)) ([470dd51](https://github.com/astrale-os/cli/commit/470dd51145a2d1d02d860a4be24db2536dc764a3))
* **studio:** write a Domain's .env whole, never half-written ([#1077](https://github.com/astrale-os/cli/issues/1077)) ([fb6ea0a](https://github.com/astrale-os/cli/commit/fb6ea0a83c162687f6076d6296ed43180c32a3cd))


### Performance Improvements

* compile CLI releases to bytecode, so every process starts sooner ([#1076](https://github.com/astrale-os/cli/issues/1076)) ([0373337](https://github.com/astrale-os/cli/commit/0373337dd94f725f3c8f7ecc9ef44fd146ee73c8))
* **deps:** move to SDK 0.6.0-beta.87, a cold Studio load about 2× faster ([#1064](https://github.com/astrale-os/cli/issues/1064)) ([f9ee0bd](https://github.com/astrale-os/cli/commit/f9ee0bd6a14d86ad8b293a261cf8539de0546441))
* **studio:** a constrained run in the launch bench, and the Views lens timed on the canvas ([#1063](https://github.com/astrale-os/cli/issues/1063)) ([37c503d](https://github.com/astrale-os/cli/commit/37c503dc5ff951ba9ecab9d50d44cff8e1090ef4))
* **studio:** an engine of long-lived workers reads Domains ([#1086](https://github.com/astrale-os/cli/issues/1086)) ([2dfee3c](https://github.com/astrale-os/cli/commit/2dfee3c436324e10a1d0ea39861dacd91519f361))
* **studio:** an engine worker's reads share the installed packages they import ([#1098](https://github.com/astrale-os/cli/issues/1098)) ([946f36b](https://github.com/astrale-os/cli/commit/946f36b826ea177ab9b2c954a8093b5e45c9062d))
* **studio:** the engine reads its first Domain alone, then widens ([#1094](https://github.com/astrale-os/cli/issues/1094)) ([71823ab](https://github.com/astrale-os/cli/commit/71823abc8d617709b0f1065eac9a47b04e267f9c))
* **studio:** the launch bench can time a built CLI ([#1075](https://github.com/astrale-os/cli/issues/1075)) ([b4b4ba8](https://github.com/astrale-os/cli/commit/b4b4ba80d0153be3782a03a1b30b1425d05147a8))

## [1.0.0-beta.189](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.188...cli/v1.0.0-beta.189) (2026-12-08)


### Features

* **commands:** astrale studio --embedded runs the Studio under an app, through a launch token and NDJSON events ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))
* **commands:** astrale studio --install installs a Project's missing Domain dependencies without asking ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))
* **commands:** astrale studio ends with a documented exit status for each way it stops ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))
* **studio:** read a Domain on one canvas, by level and by lens ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))


### Bug Fixes

* **commands:** drop astrale studio --prod, which named the default and changed nothing ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))
* **deps:** adopt SDK 0.6.0-beta.85 ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))
* **lib:** the update check writes nothing in a Domain's folder ([0efabad](https://github.com/astrale-os/cli/commit/0efabad532e0bfd3e0ec7841955d9a67de827341))

## [1.0.0-beta.188](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.187...cli/v1.0.0-beta.188) (2026-12-08)


### Features

* **commands:** read one Invocation's journal records and failure with astrale logs --invocation ([#1036](https://github.com/astrale-os/cli/issues/1036)) ([260f416](https://github.com/astrale-os/cli/commit/260f416a778d44c7a0af69a87fb1a0f5614bdd5c))


### Bug Fixes

* **commands:** name a Bundle newer than the CLI instead of an internal error ([#1031](https://github.com/astrale-os/cli/issues/1031)) ([0ff6b0e](https://github.com/astrale-os/cli/commit/0ff6b0e0a543a22109bf6395a6f9e00b8b13f92b))
* **studio:** answer only the Studio's own page ([#838](https://github.com/astrale-os/cli/issues/838)) ([47e57b2](https://github.com/astrale-os/cli/commit/47e57b21e156876e3ecbe23d39b1d7acbe48b41f))

## [1.0.0-beta.187](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.186...cli/v1.0.0-beta.187) (2026-12-08)


### Features

* **commands:** pin SDK 0.6.0-beta.83, name INSTANCE_UNCERTIFIED, show Domain Kernel compatibility ([#969](https://github.com/astrale-os/cli/issues/969)) ([d0b60ce](https://github.com/astrale-os/cli/commit/d0b60ce813a967a5356c53aba065eb5f2d71a228))
* **query:** search node names and descriptions from the command line ([#825](https://github.com/astrale-os/cli/issues/825)) ([a3250c7](https://github.com/astrale-os/cli/commit/a3250c76057425a011602f6c3ce8bacf78714d2c))
* show, confirm and operate Domain Schedules (onSchedule) ([#832](https://github.com/astrale-os/cli/issues/832)) ([1bb1b4c](https://github.com/astrale-os/cli/commit/1bb1b4c5635f571da7fd0dc874b7f8cf0d17da4a))
* **skills:** find a spent Workflow Step's cause in the Domain's Worker logs ([#961](https://github.com/astrale-os/cli/issues/961)) ([ca38387](https://github.com/astrale-os/cli/commit/ca383872440d2c0e6b7e9a440ad2b4f798d1a109))
* **skills:** teach a Domain's declared environment in the Domain skill ([#947](https://github.com/astrale-os/cli/issues/947)) ([3d8c465](https://github.com/astrale-os/cli/commit/3d8c465e047e05bde32c33520bc8e2102d13371b))
* **skills:** teach a Provider's identity and optional icon in the Domain skill ([#959](https://github.com/astrale-os/cli/issues/959)) ([0307c9b](https://github.com/astrale-os/cli/commit/0307c9be5dc553d7b573b5cf5dda0ac478674ec8))


### Bug Fixes

* **commands:** refuse a journal cursor sent with other filters instead of printing no records ([#960](https://github.com/astrale-os/cli/issues/960)) ([c8fbe39](https://github.com/astrale-os/cli/commit/c8fbe390e597e1f9226d45a8a5d7cf10b41a12d6))
* **skills:** send a Domain's jobs at fixed times to onSchedule, not a Services cron ([#935](https://github.com/astrale-os/cli/issues/935)) ([9610374](https://github.com/astrale-os/cli/commit/961037481d605988865c5a621018694521e041d6))

## [1.0.0-beta.186](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.185...cli/v1.0.0-beta.186) (2026-12-06)


### Features

* **commands:** pre-check an install on the whole state, as the Kernel does ([#929](https://github.com/astrale-os/cli/issues/929)) ([0346597](https://github.com/astrale-os/cli/commit/034659709c4eaaf58becaa16183fa47fe0b91d7e))
* **commands:** show each IdP identity's account email and name ([#926](https://github.com/astrale-os/cli/issues/926)) ([f2013cf](https://github.com/astrale-os/cli/commit/f2013cf1a78a678f09c7bc60f0e77bd94c1dc00b))
* **studio:** read each dependency footprint from the Schema's references ([#930](https://github.com/astrale-os/cli/issues/930)) ([881de3d](https://github.com/astrale-os/cli/commit/881de3d4ab7b809b111b086d86b62cd4e6138de2))


### Bug Fixes

* **skills:** teach only durable Workflows in the Domain skill ([#933](https://github.com/astrale-os/cli/issues/933)) ([de40285](https://github.com/astrale-os/cli/commit/de402851b12e83ca3b92e38b8d964a9edd544d24))
* **studio:** answer only to local Host names when bound to loopback ([#889](https://github.com/astrale-os/cli/issues/889)) ([cca11b8](https://github.com/astrale-os/cli/commit/cca11b8a4572e3d05cdb86c44af5db116c38a273))

## [1.0.0-beta.185](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.184...cli/v1.0.0-beta.185) (2026-11-28)


### Bug Fixes

* **commands:** probe the Shell before choosing the instance invite path ([#845](https://github.com/astrale-os/cli/issues/845)) ([c4587f6](https://github.com/astrale-os/cli/commit/c4587f6de1084448993c04aebc39c674f8ae02f5))

## [1.0.0-beta.184](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.183...cli/v1.0.0-beta.184) (2026-11-28)


### Bug Fixes

* **commands:** invite through Admin when the Instance's Shell is too old ([#843](https://github.com/astrale-os/cli/issues/843)) ([39bba10](https://github.com/astrale-os/cli/commit/39bba10955fb49f5873bbea8973f30841e68346d))

## [1.0.0-beta.183](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.182...cli/v1.0.0-beta.183) (2026-11-28)


### Features

* **commands:** invite into an instance through its own Shell ([#840](https://github.com/astrale-os/cli/issues/840)) ([0ecceef](https://github.com/astrale-os/cli/commit/0ecceef4eb477e2003a658750c8f300c5ef966ed))
* **commands:** restore --expires-in-days on instance invite through the Shell ([#842](https://github.com/astrale-os/cli/issues/842)) ([417d8b6](https://github.com/astrale-os/cli/commit/417d8b618ae5823d64d3a6784495bdf0f496827c))

## [1.0.0-beta.182](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.181...cli/v1.0.0-beta.182) (2026-11-28)


### Bug Fixes

* **lib:** retry owner activation while Admin reports it unavailable ([#839](https://github.com/astrale-os/cli/issues/839)) ([0c75c38](https://github.com/astrale-os/cli/commit/0c75c38f2f2ac0156cbb80d928152c71c02ee74e))
* **studio:** read a Domain with a View from its cache ([#836](https://github.com/astrale-os/cli/issues/836)) ([84231f0](https://github.com/astrale-os/cli/commit/84231f00bdf5643e76207b039d4905d839c7715c))

## [1.0.0-beta.181](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.180...cli/v1.0.0-beta.181) (2026-11-26)


### Bug Fixes

* **lib:** issue each window the credential of the release it runs ([#833](https://github.com/astrale-os/cli/issues/833)) ([1fd0246](https://github.com/astrale-os/cli/commit/1fd02466565a39808d26e798de77dfa38886c283))

## [1.0.0-beta.180](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.179...cli/v1.0.0-beta.180) (2026-11-25)


* release the skills that declare every Policy's input ([#829](https://github.com/astrale-os/cli/issues/829)) ([1d02382](https://github.com/astrale-os/cli/commit/1d023823c03f7c0c0d5d4f526934938a71995a52))

## [1.0.0-beta.179](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.178...cli/v1.0.0-beta.179) (2026-11-24)


### Features

* **commands:** draw the node selector in Spatial (@astrale-os/ui 1.0.0-beta.51) ([#823](https://github.com/astrale-os/cli/issues/823)) ([771141c](https://github.com/astrale-os/cli/commit/771141cf96b2988a95ab345f0a8cbbcac9cc434f))

## [1.0.0-beta.178](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.177...cli/v1.0.0-beta.178) (2026-11-24)


### Features

* **install:** verify compact Domain Bundles during precheck ([#821](https://github.com/astrale-os/cli/issues/821)) ([da7c9ef](https://github.com/astrale-os/cli/commit/da7c9efd8a56a700f920a3a71a05f6b6fdbcaa03))

## [1.0.0-beta.177](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.176...cli/v1.0.0-beta.177) (2026-11-24)


### Bug Fixes

* **lib:** admit UI themes in the layout the UI generator writes ([#819](https://github.com/astrale-os/cli/issues/819)) ([4bcad5a](https://github.com/astrale-os/cli/commit/4bcad5a2a99b4c9544b45d4d60c5269011d3ec42))

## [1.0.0-beta.176](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.175...cli/v1.0.0-beta.176) (2026-11-24)


### Bug Fixes

* **lib:** admit UI registry items one by one under the install contract ([#814](https://github.com/astrale-os/cli/issues/814)) ([4c0c539](https://github.com/astrale-os/cli/commit/4c0c5397a773d7b52d29af74d17eddfdb3caa0ef))

## [1.0.0-beta.175](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.174...cli/v1.0.0-beta.175) (2026-11-24)


### Features

* **lib:** select Nodes in the viewer with the Finder of @astrale-os/ui ([#815](https://github.com/astrale-os/cli/issues/815)) ([5c163e1](https://github.com/astrale-os/cli/commit/5c163e1bc134e5a1c5b7b3945251ab3c80c8fd5a))

## [1.0.0-beta.174](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.173...cli/v1.0.0-beta.174) (2026-11-22)


### Bug Fixes

* **skills:** move the adapter with the SDK and Query V6 to v7 ([#812](https://github.com/astrale-os/cli/issues/812)) ([f33115e](https://github.com/astrale-os/cli/commit/f33115e3e1950bcfd314141fa0c833a6a27c246f))

## [1.0.0-beta.173](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.172...cli/v1.0.0-beta.173) (2026-11-22)


### Bug Fixes

* **lib:** apply a startup update from the channel it was offered on ([#794](https://github.com/astrale-os/cli/issues/794)) ([93cc0ef](https://github.com/astrale-os/cli/commit/93cc0ef258986dec1bf687cb869437e1a20391cf))
* **skills:** name a subclass property by its key when the Shell declares the same name ([#811](https://github.com/astrale-os/cli/issues/811)) ([6d0e2ce](https://github.com/astrale-os/cli/commit/6d0e2cef8130dca4087d1050b903b0b714b17649))

## [1.0.0-beta.172](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.171...cli/v1.0.0-beta.172) (2026-11-22)


### Bug Fixes

* **skills:** rebuild the Domains that call the Shell and install them with it ([#808](https://github.com/astrale-os/cli/issues/808)) ([01ad63f](https://github.com/astrale-os/cli/commit/01ad63f2c5b0b7e4c5d3c7ce58d49091912ccd04))

## [1.0.0-beta.171](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.170...cli/v1.0.0-beta.171) (2026-11-21)


### Bug Fixes

* **skills:** ship the Shell 0.3 upgrade guide in a release ([#806](https://github.com/astrale-os/cli/issues/806)) ([bdb4db9](https://github.com/astrale-os/cli/commit/bdb4db98e4d961ac4fc21b551fcba5da4f3135e8))

## [1.0.0-beta.170](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.169...cli/v1.0.0-beta.170) (2026-11-21)


### Bug Fixes

* **commands:** say what --timeout bounds on commands that wait for an outcome ([#803](https://github.com/astrale-os/cli/issues/803)) ([d94506b](https://github.com/astrale-os/cli/commit/d94506b5fbf4765cb5205dc1d42a194c1d2f2446))

## [1.0.0-beta.169](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.168...cli/v1.0.0-beta.169) (2026-11-20)


### Bug Fixes

* **commands:** refuse every user-facing failure with a typed error ([#797](https://github.com/astrale-os/cli/issues/797)) ([36da644](https://github.com/astrale-os/cli/commit/36da64442fae71faf65a0ffc31f475eb09927ccc))
* **commands:** refuse unknown identity and instance names with typed errors ([#795](https://github.com/astrale-os/cli/issues/795)) ([6b16774](https://github.com/astrale-os/cli/commit/6b16774eeea3476e9f893f8a123b1f15543e0f5c))
* **host:** abandon a lost token request at the credential mint budget ([#799](https://github.com/astrale-os/cli/issues/799)) ([86ec85f](https://github.com/astrale-os/cli/commit/86ec85fc875b5321abf68975ceff787049a64be5))

## [1.0.0-beta.168](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.167...cli/v1.0.0-beta.168) (2026-11-07)


### Bug Fixes

* **deps:** update @astrale-os/sdk to 0.6.0-beta.62 ([#792](https://github.com/astrale-os/cli/issues/792)) ([705b2cb](https://github.com/astrale-os/cli/commit/705b2cb3b6b09344f621e25b312e7c4033cf8ccc))

## [1.0.0-beta.167](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.166...cli/v1.0.0-beta.167) (2026-11-06)


### Features

* **commands:** keep the last instance listing, so the directory never blocks a slug ([#790](https://github.com/astrale-os/cli/issues/790)) ([7d79f23](https://github.com/astrale-os/cli/commit/7d79f2343ffa394a94d5e95658853b3ec3bd47e0))

## [1.0.0-beta.166](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.165...cli/v1.0.0-beta.166) (2026-11-06)


### Features

* **commands:** list your instances from the sign-in directory, without Admin ([#782](https://github.com/astrale-os/cli/issues/782)) ([cd9451b](https://github.com/astrale-os/cli/commit/cd9451be5f9b3f7480c0c25e8ec68426660735c1))

## [1.0.0-beta.165](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.164...cli/v1.0.0-beta.165) (2026-11-05)


### Bug Fixes

* **commands:** describe one-hour receipts and how durable runs use their files ([#780](https://github.com/astrale-os/cli/issues/780)) ([adc5c42](https://github.com/astrale-os/cli/commit/adc5c42dc3f15a0f408eabc3562da452b6061dfd))

## [1.0.0-beta.164](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.163...cli/v1.0.0-beta.164) (2026-11-05)


### Bug Fixes

* **commands:** check a call --file field against the installed bundle before uploading ([#774](https://github.com/astrale-os/cli/issues/774)) ([ffa4893](https://github.com/astrale-os/cli/commit/ffa4893c56ca6e2a516fca01c81529749bf8d251))

## [1.0.0-beta.163](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.162...cli/v1.0.0-beta.163) (2026-11-04)


### Bug Fixes

* **commands:** describe upload receipts as usable by whoever presents them ([#777](https://github.com/astrale-os/cli/issues/777)) ([dfab432](https://github.com/astrale-os/cli/commit/dfab432230cf2d14918fd73d2227df4eb1e9e7a8))

## [1.0.0-beta.162](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.161...cli/v1.0.0-beta.162) (2026-11-04)


### Features

* **deps:** move Studio to ACP SDK 2 with claude-agent-acp 0.99.1 and codex-acp 2.5.0 ([#767](https://github.com/astrale-os/cli/issues/767)) ([80dc507](https://github.com/astrale-os/cli/commit/80dc5070ce331d72ebc725caede08bb21a3db613))
* **studio:** show the read-only Kernel schema on the canvas ([#770](https://github.com/astrale-os/cli/issues/770)) ([7866277](https://github.com/astrale-os/cli/commit/7866277037c59d2a217e5cfd5e042e2506989357))


### Bug Fixes

* **deps:** move to SDK 0.6.0-beta.56 for hono 4.13.14 ([#771](https://github.com/astrale-os/cli/issues/771)) ([fbf9aff](https://github.com/astrale-os/cli/commit/fbf9aff6773d236266059639436daf9a80824739))
* **deps:** update ip-address to 10.7.5 for its moderate advisories ([#772](https://github.com/astrale-os/cli/issues/772)) ([0a62b02](https://github.com/astrale-os/cli/commit/0a62b02153524811c17df4a024a94779b1528261))

## [1.0.0-beta.161](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.160...cli/v1.0.0-beta.161) (2026-11-03)


### Bug Fixes

* **deps:** move claude-agent-acp to 0.93.0 for zod 4.6.7 ([#765](https://github.com/astrale-os/cli/issues/765)) ([cd46916](https://github.com/astrale-os/cli/commit/cd46916c00fbe382a926e4233ade2dc0858ba8cc))
* **deps:** move to SDK 0.6.0-beta.53 and zod 4.6.7 ([#762](https://github.com/astrale-os/cli/issues/762)) ([314e06e](https://github.com/astrale-os/cli/commit/314e06ee553e0bff5889d57ca853ffed48138929))
* **deps:** move to Shell 0.7.0-beta.12 for zod 4.6.7 ([#764](https://github.com/astrale-os/cli/issues/764)) ([2f32305](https://github.com/astrale-os/cli/commit/2f32305c0f730a12827fba77a46e82a155deafb7))

## [1.0.0-beta.160](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.159...cli/v1.0.0-beta.160) (2026-11-03)


### Features

* **commands:** upload files and pass their receipts with call --file ([#753](https://github.com/astrale-os/cli/issues/753)) ([8d99e6c](https://github.com/astrale-os/cli/commit/8d99e6c57e2bb9f8b7a50dfdea246ea75dd23af8))


### Bug Fixes

* **deps:** move to adapter-cloudflare 0.5.0-beta.207 (Wrangler 4.153) ([#759](https://github.com/astrale-os/cli/issues/759)) ([f5cb50f](https://github.com/astrale-os/cli/commit/f5cb50fe083683804a2a75d77e3623ad9c84e1a3))

## [1.0.0-beta.159](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.158...cli/v1.0.0-beta.159) (2026-11-02)


### Bug Fixes

* **studio:** rebuild Domain icons from an SVG allowlist ([#751](https://github.com/astrale-os/cli/issues/751)) ([5b3c521](https://github.com/astrale-os/cli/commit/5b3c52157c65b0c72e64f02a1633cdcf5c9d52a1))

## [1.0.0-beta.158](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.157...cli/v1.0.0-beta.158) (2026-11-02)


### Bug Fixes

* **lib:** install from the version release a channel pointer names ([#742](https://github.com/astrale-os/cli/issues/742)) ([55f3da1](https://github.com/astrale-os/cli/commit/55f3da15a92afca2576a2a5cc13e33f37c665038))

## [1.0.0-beta.157](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.156...cli/v1.0.0-beta.157) (2026-11-02)


* cut the first release with channel pointers ([#749](https://github.com/astrale-os/cli/issues/749)) ([7655d6c](https://github.com/astrale-os/cli/commit/7655d6c31683435414c796d0afa0d3db7292d7dd))

## [1.0.0-beta.156](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.155...cli/v1.0.0-beta.156) (2026-11-02)


* cut the first immutable CLI release ([#746](https://github.com/astrale-os/cli/issues/746)) ([906a916](https://github.com/astrale-os/cli/commit/906a916d2af45e49adc64a9f1d3deea98c9313d7))

## [1.0.0-beta.155](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.154...cli/v1.0.0-beta.155) (2026-10-27)


### Bug Fixes

* **commands:** resend Kernel refusals that ask for a retry, within --timeout ([#731](https://github.com/astrale-os/cli/issues/731)) ([23fb149](https://github.com/astrale-os/cli/commit/23fb14989b889912eed1002328d30ccafd790bfb))


### Performance Improvements

* **commands:** watch a maintenance session at the pace it can learn something ([#733](https://github.com/astrale-os/cli/issues/733)) ([9f1cd55](https://github.com/astrale-os/cli/commit/9f1cd5555e237780cee4bb682fced13d2d990123))

## [1.0.0-beta.154](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.153...cli/v1.0.0-beta.154) (2026-10-19)


### Bug Fixes

* **identity:** carry Kernel registrations in identity exports ([#726](https://github.com/astrale-os/cli/issues/726)) ([71cf247](https://github.com/astrale-os/cli/commit/71cf2471896833a3f9ce2c160b9547ee84149bbd))

## [1.0.0-beta.153](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.152...cli/v1.0.0-beta.153) (2026-10-18)


### Bug Fixes

* **deps:** run on SDK 0.6.0-beta.38 ([#724](https://github.com/astrale-os/cli/issues/724)) ([5d48011](https://github.com/astrale-os/cli/commit/5d480114b40a83fe792064f28bc18e3b057f6c9b))

## [1.0.0-beta.152](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.151...cli/v1.0.0-beta.152) (2026-10-18)


### Bug Fixes

* **deps:** run on SDK 0.6.0-beta.37 ([#722](https://github.com/astrale-os/cli/issues/722)) ([9fedb86](https://github.com/astrale-os/cli/commit/9fedb869c347ace4c50cb2a54b0e2f8fc045752f))
* ignore inherited Object.prototype keys when resolving identity names ([#720](https://github.com/astrale-os/cli/issues/720)) ([e1cbca3](https://github.com/astrale-os/cli/commit/e1cbca38a9fc738e1285dcef8914d6c1809e4395))
* **lib:** validate JWKS shape and stop mapBounded after the first rejection ([#719](https://github.com/astrale-os/cli/issues/719)) ([bc6f692](https://github.com/astrale-os/cli/commit/bc6f692c2cfb8c1514a569be1f61589e94bfd1e2))

## [1.0.0-beta.151](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.150...cli/v1.0.0-beta.151) (2026-10-15)


### Features

* **download:** stream the file a node holds in a blob property ([#715](https://github.com/astrale-os/cli/issues/715)) ([45d17df](https://github.com/astrale-os/cli/commit/45d17df1ae8cc4606e664188b9ee7284def83224))

## [1.0.0-beta.150](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.149...cli/v1.0.0-beta.150) (2026-10-15)


### Features

* **studio:** show the version each Domain runs on the active instance ([#709](https://github.com/astrale-os/cli/issues/709)) ([490b50d](https://github.com/astrale-os/cli/commit/490b50dd59ffa625ca40ea182c0887ca6cc59681))


### Bug Fixes

* **commands:** accept every View name the Kernel admits in astrale view ([#710](https://github.com/astrale-os/cli/issues/710)) ([ee5db12](https://github.com/astrale-os/cli/commit/ee5db12edd95e486f2b4c56d0eda9fd43940e600))
* **commands:** drop the token expiry and default-identity lines from human login output ([#704](https://github.com/astrale-os/cli/issues/704)) ([7401639](https://github.com/astrale-os/cli/commit/7401639b8996bb2998bf42328d1920765c1465b9))
* **deps:** adopt SDK 0.6.0-beta.36 on Kernel beta.10, which decodes an admission age ([#711](https://github.com/astrale-os/cli/issues/711)) ([dae5020](https://github.com/astrale-os/cli/commit/dae50206cb65f08005487bf0b225cb8106dfe1fd))
* **lib:** stop offering an older latest release as an update to beta installs ([#707](https://github.com/astrale-os/cli/issues/707)) ([d569880](https://github.com/astrale-os/cli/commit/d569880de1b1c1623d9ee4ce7eadfdb1d63d70d8))
* **studio:** show a loader while the instances load ([#708](https://github.com/astrale-os/cli/issues/708)) ([b0a6481](https://github.com/astrale-os/cli/commit/b0a6481c8f3df23acbbc618c4a943fbac4f77862))

## [1.0.0-beta.149](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.148...cli/v1.0.0-beta.149) (2026-10-14)


### Features

* **studio:** work on owned Instances and open Views as any identity ([#699](https://github.com/astrale-os/cli/issues/699)) ([8e53576](https://github.com/astrale-os/cli/commit/8e53576eedf2862493d2f784a8d537996dccf6dc))


### Bug Fixes

* **lib:** upgrade pre-V1 local registries instead of refusing them ([#703](https://github.com/astrale-os/cli/issues/703)) ([680402e](https://github.com/astrale-os/cli/commit/680402ef8234bfb9a376ac24e64c760abc46262c))

## [1.0.0-beta.148](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.147...cli/v1.0.0-beta.148) (2026-10-13)


### Bug Fixes

* **issue:** edit only the title or only the body, and refuse invalid UTF-8 on stdin ([#700](https://github.com/astrale-os/cli/issues/700)) ([a983ad0](https://github.com/astrale-os/cli/commit/a983ad0d94209601633fdff33c625844919175f6))

## [1.0.0-beta.147](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.146...cli/v1.0.0-beta.147) (2026-10-13)


### Bug Fixes

* **commands:** read an Issue's description from its body, then from the Kernel description ([#696](https://github.com/astrale-os/cli/issues/696)) ([17c5919](https://github.com/astrale-os/cli/commit/17c5919da011502101a08fb812b4f34928ca0d78))
* **lib:** keep a copied IdP session from signing its original home out ([#697](https://github.com/astrale-os/cli/issues/697)) ([cdded79](https://github.com/astrale-os/cli/commit/cdded79b128dc128c50d2b9a7a75ab908acda03e))

## [1.0.0-beta.146](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.145...cli/v1.0.0-beta.146) (2026-10-13)


### Features

* **commands:** wait with --wait up to --timeout, and call and wait in one command ([#681](https://github.com/astrale-os/cli/issues/681)) ([2fca644](https://github.com/astrale-os/cli/commit/2fca64482f9efa92839cf8405f981c44e7886ff8))


### Bug Fixes

* **commands:** clean up instance root identity after deletion ([#691](https://github.com/astrale-os/cli/issues/691)) ([6b37f74](https://github.com/astrale-os/cli/commit/6b37f746e85a332f62d30ed0684ed62c8f80b3d6))
* **commands:** read your own issue reports as yourself, not through the Admin Domain ([#689](https://github.com/astrale-os/cli/issues/689)) ([051978c](https://github.com/astrale-os/cli/commit/051978c67b87db533dfc04347c089f0e468b155b))
* **commands:** refuse call input the Kernel client cannot send, naming its path ([#693](https://github.com/astrale-os/cli/issues/693)) ([61ab3d2](https://github.com/astrale-os/cli/commit/61ab3d298a54ae8675be08899511662d5ae3ee7e))
* **commands:** run graph commands as the user on every target, the Admin included ([#695](https://github.com/astrale-os/cli/issues/695)) ([4ee3d17](https://github.com/astrale-os/cli/commit/4ee3d178b31d6ff4fe760033acc9fa12a0371f75))
* **commands:** show an issue report refusal as a refusal, keep only an unknown outcome for --retry ([#694](https://github.com/astrale-os/cli/issues/694)) ([e9c9a3f](https://github.com/astrale-os/cli/commit/e9c9a3f9325e33a3a76f4d2a047443806728c994))
* **lib:** warn at login when the account has no access to Admin ([#692](https://github.com/astrale-os/cli/issues/692)) ([3b359f5](https://github.com/astrale-os/cli/commit/3b359f596bd4d01e6eb11dc4e015214d7f1e820d))

## [1.0.0-beta.145](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.144...cli/v1.0.0-beta.145) (2026-10-13)


### Bug Fixes

* **lib:** report a refused session file, not an expired session ([#685](https://github.com/astrale-os/cli/issues/685)) ([538581d](https://github.com/astrale-os/cli/commit/538581d1e8e5939e5a6617a7105dd3c660af3bd8))

## [1.0.0-beta.144](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.143...cli/v1.0.0-beta.144) (2026-10-12)


### Bug Fixes

* **deps:** consume published Shell beta.5 in CLI and Studio ([#683](https://github.com/astrale-os/cli/issues/683)) ([cf910f8](https://github.com/astrale-os/cli/commit/cf910f8699879eaf300ed85bdb6c10d264ce02d0))

## [1.0.0-beta.143](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.142...cli/v1.0.0-beta.143) (2026-10-12)


### ⚠ BREAKING CHANGES

* **commands:** one astrale execution group for every Execution, on SDK 0.6.0-beta.31 and Kernel beta.8

### Features

* **commands:** follow, edit and archive your own issue reports ([#672](https://github.com/astrale-os/cli/issues/672)) ([ffa067f](https://github.com/astrale-os/cli/commit/ffa067fbfa41c21df62f37e69f85da13c8702135))
* **commands:** one astrale execution group for every Execution, on SDK 0.6.0-beta.31 and Kernel beta.8 ([f290d5e](https://github.com/astrale-os/cli/commit/f290d5e285c6702f11a8f8f1c8c2d1f0c4f2e2c3))


### Bug Fixes

* **commands:** install and uninstall output that says what happened and what to do next ([#677](https://github.com/astrale-os/cli/issues/677)) ([01ade25](https://github.com/astrale-os/cli/commit/01ade259527abd265e83e2a4993f816f2affd9d7))

## [1.0.0-beta.142](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.141...cli/v1.0.0-beta.142) (2026-10-11)


### Features

* support durable executions and installation maintenance ([#674](https://github.com/astrale-os/cli/issues/674)) ([e5a7daf](https://github.com/astrale-os/cli/commit/e5a7daf6190b2a10a2d5da2d3a29bcbbe6f3f1b1))

## [1.0.0-beta.141](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.140...cli/v1.0.0-beta.141) (2026-10-11)


### ⚠ BREAKING CHANGES

* **admin:** list Instances through Admin's Instance.list ([#671](https://github.com/astrale-os/cli/issues/671))

### Bug Fixes

* **admin:** list Instances through Admin's Instance.list ([#671](https://github.com/astrale-os/cli/issues/671)) ([9912d3b](https://github.com/astrale-os/cli/commit/9912d3b90cc45ca9607a98a6561462f2a60a577a))

## [1.0.0-beta.140](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.139...cli/v1.0.0-beta.140) (2026-10-11)


### Bug Fixes

* **commands:** retain durable execution observation context ([#661](https://github.com/astrale-os/cli/issues/661)) ([3f9ab00](https://github.com/astrale-os/cli/commit/3f9ab00b72ed88e0e408890bfc4647e097149cc4))
* **lib:** evict a cached exchange credential the Kernel refuses ([#660](https://github.com/astrale-os/cli/issues/660)) ([675e2df](https://github.com/astrale-os/cli/commit/675e2dfb1ce42ef77f52eba79ec3546cadabccbd))

## [1.0.0-beta.139](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.138...cli/v1.0.0-beta.139) (2026-10-11)


### Bug Fixes

* **lib:** hold View credentials through credentials() ([#646](https://github.com/astrale-os/cli/issues/646)) ([13ee3a6](https://github.com/astrale-os/cli/commit/13ee3a6ecb2eed3291b6ceb6942b7ddc886b8921))
* **lib:** let managed Instance users act for themselves ([#656](https://github.com/astrale-os/cli/issues/656)) ([8e9cb72](https://github.com/astrale-os/cli/commit/8e9cb723dbd8b07d20b4699547d21d8768d8be2c))
* **lib:** stop instance create at a refused, failed operation ([#648](https://github.com/astrale-os/cli/issues/648)) ([e167d31](https://github.com/astrale-os/cli/commit/e167d31abac9679212eeeceb2954c41de8b25d76))

## [1.0.0-beta.138](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.137...cli/v1.0.0-beta.138) (2026-10-10)


### Bug Fixes

* **lib:** target the production Admin coordinates ([#641](https://github.com/astrale-os/cli/issues/641)) ([aea4708](https://github.com/astrale-os/cli/commit/aea47085b6626ecc787de30ad130edda22e628d4))
* preserve Studio documents through interrupted migration ([#642](https://github.com/astrale-os/cli/issues/642)) ([d22f75b](https://github.com/astrale-os/cli/commit/d22f75b6a6576904a23fc49cfd070c58a4d60dde))

## [1.0.0-beta.137](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.136...cli/v1.0.0-beta.137) (2026-10-10)


### Features

* **commands:** claim a Domain origin through the registry plumbing ([#637](https://github.com/astrale-os/cli/issues/637)) ([9fbeeda](https://github.com/astrale-os/cli/commit/9fbeedad0364b3fe2f354a963f31433a2ef790e9))


### Bug Fixes

* **lib:** recover asset lock ownership and adopt the published cohort ([#640](https://github.com/astrale-os/cli/issues/640)) ([6929b87](https://github.com/astrale-os/cli/commit/6929b87c39f6d681ed60904593e4411793611495))

## [1.0.0-beta.136](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.135...cli/v1.0.0-beta.136) (2026-10-10)


### ⚠ BREAKING CHANGES

* **commands:** close canonical release and CLI contracts ([#632](https://github.com/astrale-os/cli/issues/632))

* **commands:** close canonical release and CLI contracts ([#632](https://github.com/astrale-os/cli/issues/632)) ([fa4b672](https://github.com/astrale-os/cli/commit/fa4b67252e2be61af60be668377a3b9c80d53167))


### Features

* **commands:** complete prepared Admin access at WorkOS login ([#634](https://github.com/astrale-os/cli/issues/634)) ([db160db](https://github.com/astrale-os/cli/commit/db160db1d889cadd6eda746111b0b32c06d73236))

## [1.0.0-beta.135](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.134...cli/v1.0.0-beta.135) (2026-10-09)


### Features

* promote qualified CLI releases to latest ([#411](https://github.com/astrale-os/cli/issues/411)) ([465c2c1](https://github.com/astrale-os/cli/commit/465c2c1fbcc71091f395a41678cd425f24263343))


### Bug Fixes

* **viewer:** adopt handshake v2 with separate host credentials ([#631](https://github.com/astrale-os/cli/issues/631)) ([11c5028](https://github.com/astrale-os/cli/commit/11c5028fbe5b8ee2dade0c3392c487076cf3a9c3))

## [1.0.0-beta.134](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.133...cli/v1.0.0-beta.134) (2026-10-09)


### Features

* **commands:** omit attenuation when issuing service tokens ([#542](https://github.com/astrale-os/cli/issues/542)) ([5330c39](https://github.com/astrale-os/cli/commit/5330c3931a656ef7b122cee9659c6e3d168507e8))
* **commands:** show the Shell User an Instance invitation reserves ([#567](https://github.com/astrale-os/cli/issues/567)) ([ce6f5ca](https://github.com/astrale-os/cli/commit/ce6f5ca982b72d6165fb30f5e6e1d7c9656a85b1))


### Bug Fixes

* **lib:** heal stale Domain issuers before application calls ([#627](https://github.com/astrale-os/cli/issues/627)) ([772b953](https://github.com/astrale-os/cli/commit/772b95379e38a2feeb1bdfa62fac5d201bf5e657))

## [1.0.0-beta.133](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.132...cli/v1.0.0-beta.133) (2026-10-08)


### Bug Fixes

* **commands:** treat SCHEMA_NOT_FOUND as a first install when planning issuer consent ([#625](https://github.com/astrale-os/cli/issues/625)) ([5b14c5b](https://github.com/astrale-os/cli/commit/5b14c5b6e735fab988d401e498f47255f2b793c8))

## [1.0.0-beta.132](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.131...cli/v1.0.0-beta.132) (2026-10-08)


### ⚠ BREAKING CHANGES

* **commands:** astrale view no longer accepts a node path or @id, and --target is removed; pass the Domain origin (with --view SLUG) or a ViewPath and let the View route to the node. --list and the JSON candidates drop origin, and VIEW_TARGET_REQUIRED is gone. Studio contracts drop targetRequired, targets, target, targetId, ViewInfo.viewFor, IrView.target and the view-changed diff kind.

### Features

* **commands:** open Views by Domain, never for a node ([#578](https://github.com/astrale-os/cli/issues/578)) ([b5922e4](https://github.com/astrale-os/cli/commit/b5922e4ebf174993f5cdbc0628142262e60587af))


### Bug Fixes

* **commands:** consent to issuer changes for unlisted installations ([#623](https://github.com/astrale-os/cli/issues/623)) ([c532a74](https://github.com/astrale-os/cli/commit/c532a74d49dd14f1d92f27b5edcb824530f34818))
* **studio:** domain eye draws the action, plus a ring tab icon ([#619](https://github.com/astrale-os/cli/issues/619)) ([bf3daf1](https://github.com/astrale-os/cli/commit/bf3daf123f7bfb45284bd4a8a6e3e1572e520bf4))

## [1.0.0-beta.131](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.130...cli/v1.0.0-beta.131) (2026-10-07)


### Features

* **studio:** full-height resizable chat tab column by default ([#618](https://github.com/astrale-os/cli/issues/618)) ([b65be5e](https://github.com/astrale-os/cli/commit/b65be5ee0fc6f35e19281e81d2fb8b85ef6668d6))


### Bug Fixes

* **commands:** preserve the active target during instance creation ([#613](https://github.com/astrale-os/cli/issues/613)) ([c864870](https://github.com/astrale-os/cli/commit/c8648701b35e06272f180f3261e301290a187da4))
* **studio:** show a failure the agent also said as a message only once ([#616](https://github.com/astrale-os/cli/issues/616)) ([412c010](https://github.com/astrale-os/cli/commit/412c01093e638429da0bdcc2eb2607c31af1868c))

## [1.0.0-beta.130](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.129...cli/v1.0.0-beta.130) (2026-10-06)


### Features

* **commands:** filter the journal by recorded caller (D01) ([#543](https://github.com/astrale-os/cli/issues/543)) ([7cbe310](https://github.com/astrale-os/cli/commit/7cbe3105521a9c37ee7cc3f5064164c27ed21322))
* **commands:** pre-check Domain compatibility and propose compatible dependents ([#597](https://github.com/astrale-os/cli/issues/597)) ([3f71322](https://github.com/astrale-os/cli/commit/3f71322c0f1ccdc331b8b7720d4c26ccbc044f60))


### Bug Fixes

* **commands:** report a missing snapshot target as a usage error ([#612](https://github.com/astrale-os/cli/issues/612)) ([6079524](https://github.com/astrale-os/cli/commit/607952434eeb777a535dd7d58c785d1bff768793))
* **lib:** stop closed View servers from exiting their caller ([#607](https://github.com/astrale-os/cli/issues/607)) ([240326c](https://github.com/astrale-os/cli/commit/240326c740f725795919fa05232078a588b0f644))
* retain View sessions when process signals are denied ([#602](https://github.com/astrale-os/cli/issues/602)) ([d38d8aa](https://github.com/astrale-os/cli/commit/d38d8aa5d662111bbd420d756921c16857581afc))
* start Studio from a config file target ([#606](https://github.com/astrale-os/cli/issues/606)) ([96f298b](https://github.com/astrale-os/cli/commit/96f298b24a221b6c82135c380db24c1befb55bfa))
* **studio:** bound delegated CLI capture lifetime ([#608](https://github.com/astrale-os/cli/issues/608)) ([d6b7806](https://github.com/astrale-os/cli/commit/d6b780625aeb96fd8f01c085ba4faf3409487b38))
* **studio:** open new chat tabs with the current tab's model and effort ([#611](https://github.com/astrale-os/cli/issues/611)) ([6d1f41a](https://github.com/astrale-os/cli/commit/6d1f41a05d8c5db683360b790b2a37c9b56ae020))
* **viewer:** show credential expiry and recover without losing input ([#603](https://github.com/astrale-os/cli/issues/603)) ([81068cf](https://github.com/astrale-os/cli/commit/81068cff0af6b4d6e20b321b7b7ea58c65691f02))

## [1.0.0-beta.129](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.128...cli/v1.0.0-beta.129) (2026-10-06)


### Features

* **commands:** install origin@version ([#594](https://github.com/astrale-os/cli/issues/594)) ([d61ec0f](https://github.com/astrale-os/cli/commit/d61ec0f884b3fd89c8fde987f7e75a5d152f8847))
* **commands:** show what runs on an instance ([#593](https://github.com/astrale-os/cli/issues/593)) ([25e0f95](https://github.com/astrale-os/cli/commit/25e0f95b7865bbd40f9d1e2a719adeaf3564434f))

## [1.0.0-beta.128](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.127...cli/v1.0.0-beta.128) (2026-10-06)


### Features

* **lib:** read and write the Domain version registry ([#592](https://github.com/astrale-os/cli/issues/592)) ([ce5eded](https://github.com/astrale-os/cli/commit/ce5eded96099757cbb7dfd2abea9d744c6c5b411))


### Bug Fixes

* **admin:** read Fleet catalogs and set defaults on Admin's one Domain per origin ([#598](https://github.com/astrale-os/cli/issues/598)) ([79064b6](https://github.com/astrale-os/cli/commit/79064b6b090aff5c41a3179f28b1144cd1f0a0d3))

## [1.0.0-beta.127](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.126...cli/v1.0.0-beta.127) (2026-10-05)


### ⚠ BREAKING CHANGES

* **commands:** a URL reference no longer installs through the Admin catalog route; it always goes to the instance Kernel. A bare origin still uses the catalog.

### Features

* **commands:** consent to an issuer change on install ([#583](https://github.com/astrale-os/cli/issues/583)) ([d02e446](https://github.com/astrale-os/cli/commit/d02e4460c93bea119e2dc66e4b77d619fcb703b1))
* **commands:** install several Domains in one atomic Kernel operation ([#582](https://github.com/astrale-os/cli/issues/582)) ([a239c9b](https://github.com/astrale-os/cli/commit/a239c9b33f5759af7e553b3cb21b85f4916cd9ce))


### Bug Fixes

* **studio:** scaffold Domains without the removed --instance flag ([#587](https://github.com/astrale-os/cli/issues/587)) ([cae2a61](https://github.com/astrale-os/cli/commit/cae2a61ec9b7c63bf3881554f6eebf54be92e18b))

## [1.0.0-beta.126](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.125...cli/v1.0.0-beta.126) (2026-10-04)


### Features

* **commands:** call Domain functions on the Admin instance ([#579](https://github.com/astrale-os/cli/issues/579)) ([134c5d6](https://github.com/astrale-os/cli/commit/134c5d6c380a5295151f1efe4d609cca59ad1903))
* **studio:** drop agent builds no live Studio holds and prefetch them on update ([#588](https://github.com/astrale-os/cli/issues/588)) ([5d43aac](https://github.com/astrale-os/cli/commit/5d43aacd57040750cf1529204ff2c4b5a7570be0))
* **studio:** lead the running agent line with time and actions, then its words ([#590](https://github.com/astrale-os/cli/issues/590)) ([62f3c3f](https://github.com/astrale-os/cli/commit/62f3c3f18600a4af329226cecb46a6bbd60df0c2))


### Bug Fixes

* **deps:** build the CLI on SDK 0.6.0-beta.11 and its Domain definition ([#581](https://github.com/astrale-os/cli/issues/581)) ([80bb2a5](https://github.com/astrale-os/cli/commit/80bb2a539a4823f880e7ec0fae5a864f879af380))
* **studio:** one clear Continue for any turn that stopped short ([#591](https://github.com/astrale-os/cli/issues/591)) ([422673d](https://github.com/astrale-os/cli/commit/422673d681b1094d67c2399a5cce656c43b6da92))


### Performance Improvements

* **lib:** remember the installed Shell issuer per bookmark and heal on refusal ([#580](https://github.com/astrale-os/cli/issues/580)) ([13a0387](https://github.com/astrale-os/cli/commit/13a0387c358b799affea72bb521101006b8fb8af))

## [1.0.0-beta.125](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.124...cli/v1.0.0-beta.125) (2026-10-04)


### Features

* **studio:** pin Claude Code and Codex to the builds the ACP adapters were written for ([#577](https://github.com/astrale-os/cli/issues/577)) ([67a687d](https://github.com/astrale-os/cli/commit/67a687d6a4bcdfa13f4696d8b097d87109511c14))
* **studio:** rename and reorder agent chat tabs ([#576](https://github.com/astrale-os/cli/issues/576)) ([478802c](https://github.com/astrale-os/cli/commit/478802ca1b9cc8a8b299da18e96f5d6bc2bafc26))


### Bug Fixes

* adopt compact durable SDK and recover Studio imports ([f73e2ea](https://github.com/astrale-os/cli/commit/f73e2ead1cb0610ae2cd1b495f8801a9848a506a))
* **lib:** exchange at the installed Shell's issuer ([#573](https://github.com/astrale-os/cli/issues/573)) ([6299b2f](https://github.com/astrale-os/cli/commit/6299b2fb9699d491d94bc6fc0ec44b3db1599aa3))

## [1.0.0-beta.124](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.123...cli/v1.0.0-beta.124) (2026-09-28)


### Features

* **cli:** report issues to Admin with optional project and instance context ([#563](https://github.com/astrale-os/cli/issues/563)) ([441fd33](https://github.com/astrale-os/cli/commit/441fd332709de063c42bba89e82f78f93f8fb431))


### Bug Fixes

* **commands:** follow the journal without duplicates, stalls, silent gaps or a drain cap ([#565](https://github.com/astrale-os/cli/issues/565)) ([ae522e1](https://github.com/astrale-os/cli/commit/ae522e1531466800e8fd61635d142b0fa1170af1))
* **commands:** import an Instance root identity whichever Fleet holds it ([#566](https://github.com/astrale-os/cli/issues/566)) ([903edb7](https://github.com/astrale-os/cli/commit/903edb746d183216bce26ecef9a8846318a27194))


### Performance Improvements

* **lib:** remember Domain installations instead of reading them on every call ([#560](https://github.com/astrale-os/cli/issues/560)) ([e0f3754](https://github.com/astrale-os/cli/commit/e0f3754e23322b80ee11933e370a5d3bbe74a1be))

## [1.0.0-beta.123](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.122...cli/v1.0.0-beta.123) (2026-09-25)


### Bug Fixes

* **lib:** stop treating -i and --url as the Admin kernel ([#556](https://github.com/astrale-os/cli/issues/556)) ([92d6ad1](https://github.com/astrale-os/cli/commit/92d6ad150b59d4cc367ee46b3759c1d08a09a8e3))

## [1.0.0-beta.122](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.121...cli/v1.0.0-beta.122) (2026-09-25)


### Bug Fixes

* **deps:** mount viewer Views with Shell 0.6.0-beta.3 ([#554](https://github.com/astrale-os/cli/issues/554)) ([9723bd8](https://github.com/astrale-os/cli/commit/9723bd822d1822b74c069b1326b793e10a243bed))

## [1.0.0-beta.121](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.120...cli/v1.0.0-beta.121) (2026-09-25)


### Bug Fixes

* **host:** grant astrale view only the browser profile the GUI grants ([#552](https://github.com/astrale-os/cli/issues/552)) ([fcc25fe](https://github.com/astrale-os/cli/commit/fcc25fe3c4c3902d395a9693578dca58e7eb1e3b))

## [1.0.0-beta.120](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.119...cli/v1.0.0-beta.120) (2026-09-24)


### Features

* **studio:** add an opt-in onboarding tour ([#551](https://github.com/astrale-os/cli/issues/551)) ([271c21b](https://github.com/astrale-os/cli/commit/271c21bd6cc86b4e1744ba10b48636592363b935))


### Bug Fixes

* **studio:** imported frames nobody moved follow the domain importing them ([#545](https://github.com/astrale-os/cli/issues/545)) ([f04db3a](https://github.com/astrale-os/cli/commit/f04db3adcc2984da2ced742958e419f1ddc830da))
* **studio:** show the bottom dock opened in the dock picker ([#549](https://github.com/astrale-os/cli/issues/549)) ([9c58ae6](https://github.com/astrale-os/cli/commit/9c58ae62882f1ca7c12f06c14315b019fa10f97d))
* **studio:** tighten the agent prompt and bridge tool contracts ([#548](https://github.com/astrale-os/cli/issues/548)) ([cbf7bba](https://github.com/astrale-os/cli/commit/cbf7bba16c097acbc9615e828ec4453a1e0749cc))

## [1.0.0-beta.119](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.118...cli/v1.0.0-beta.119) (2026-09-23)


### Features

* **studio:** fold an agent turn's work into one line that unfolds on demand ([#539](https://github.com/astrale-os/cli/issues/539)) ([1a8488e](https://github.com/astrale-os/cli/commit/1a8488ea575b81eff27f405a2cb506305ce3763a))

## [1.0.0-beta.118](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.117...cli/v1.0.0-beta.118) (2026-09-23)


### Bug Fixes

* **auth:** adopt the session Auth API and published SDK ([#521](https://github.com/astrale-os/cli/issues/521)) ([5450337](https://github.com/astrale-os/cli/commit/5450337662b5ea5756351e3c64478b8fdd51ab16))
* **studio:** point handler wiring at the declaring module ([#537](https://github.com/astrale-os/cli/issues/537)) ([779c4e9](https://github.com/astrale-os/cli/commit/779c4e9feef61dc3597297144c3e34d1ab60ea9f))

## [1.0.0-beta.117](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.116...cli/v1.0.0-beta.117) (2026-09-22)


### Features

* **studio:** failed agent turns as a quiet chip with a full diagnostic view ([#528](https://github.com/astrale-os/cli/issues/528)) ([f73c011](https://github.com/astrale-os/cli/commit/f73c011138ea748bf5d8ca9e77e75013195ace77))
* **studio:** one-click diagnostic copy and a crisp reasoning meter ([#526](https://github.com/astrale-os/cli/issues/526)) ([40fe611](https://github.com/astrale-os/cli/commit/40fe611fd812173ddeeba6e56227b87ffb655782))
* **studio:** open comments are signalled, not sent, until attached ([#529](https://github.com/astrale-os/cli/issues/529)) ([a2010ac](https://github.com/astrale-os/cli/commit/a2010acacbf8fb9795d4a951654afdc34633f44f))

## [1.0.0-beta.116](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.115...cli/v1.0.0-beta.116) (2026-09-22)


### Features

* inspect traces with correlated journal evidence and coverage ([#515](https://github.com/astrale-os/cli/issues/515)) ([a40ef52](https://github.com/astrale-os/cli/commit/a40ef52625937847436af67e47cb77d11907d317))


### Bug Fixes

* **studio:** keep each chat's composer draft on its own tab ([#523](https://github.com/astrale-os/cli/issues/523)) ([b502df4](https://github.com/astrale-os/cli/commit/b502df4564a6f95b1c92453f3f5df9b33350f976))

## [1.0.0-beta.115](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.114...cli/v1.0.0-beta.115) (2026-09-21)


### Bug Fixes

* **ci:** enable Chromium for Studio development ([#512](https://github.com/astrale-os/cli/issues/512)) ([0dcc933](https://github.com/astrale-os/cli/commit/0dcc933c176a054b099d495a12a230de7de3fb5d))
* **studio:** clarify method contracts and authentication indicators ([#471](https://github.com/astrale-os/cli/issues/471)) ([98700be](https://github.com/astrale-os/cli/commit/98700be59531f9a0f3ffe2ee90d535250b3773f9))

## [1.0.0-beta.114](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.113...cli/v1.0.0-beta.114) (2026-09-17)


### Features

* **studio:** resize details and navigate policy consumers ([#506](https://github.com/astrale-os/cli/issues/506)) ([313b658](https://github.com/astrale-os/cli/commit/313b658278ea0bcd250d4255e9657827a022d638))

## [1.0.0-beta.113](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.112...cli/v1.0.0-beta.113) (2026-09-17)


### Bug Fixes

* resume failed instances through their retained Admin operation ([#503](https://github.com/astrale-os/cli/issues/503)) ([a29ac37](https://github.com/astrale-os/cli/commit/a29ac37d959b20d0ca78821b0be97e0e11c4d965))
* **studio:** drag external frames through inspectable cards ([#505](https://github.com/astrale-os/cli/issues/505)) ([5f55ee8](https://github.com/astrale-os/cli/commit/5f55ee8379a4d0dc8b49ad0c8d9736322c678aff))

## [1.0.0-beta.112](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.111...cli/v1.0.0-beta.112) (2026-09-17)


### Features

* **studio:** surface unread replies and group schema members ([#501](https://github.com/astrale-os/cli/issues/501)) ([0e9099a](https://github.com/astrale-os/cli/commit/0e9099a88c1817e3c350fbc810dd1ad6c81d7886))

## [1.0.0-beta.111](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.110...cli/v1.0.0-beta.111) (2026-09-16)


### Bug Fixes

* **studio:** stabilize discovery and flatten module contents ([#499](https://github.com/astrale-os/cli/issues/499)) ([7625cb7](https://github.com/astrale-os/cli/commit/7625cb72e2c0d3461fa253355957533db3286cb0))

## [1.0.0-beta.110](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.109...cli/v1.0.0-beta.110) (2026-09-16)


### Bug Fixes

* **studio:** clarify datasets and policy navigation ([#497](https://github.com/astrale-os/cli/issues/497)) ([7b449fc](https://github.com/astrale-os/cli/commit/7b449fc6670d6425b6706abb6f95351c95fc0fb6))

## [1.0.0-beta.109](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.108...cli/v1.0.0-beta.109) (2026-09-16)


### Bug Fixes

* **studio:** hide Kernel implementation classes and suppress Kernel inheritance edges ([#494](https://github.com/astrale-os/cli/issues/494)) ([314d35c](https://github.com/astrale-os/cli/commit/314d35cd6dc5a6e2ea4087408fc6dcff4bb66900))
* **studio:** simplify module frames ([#496](https://github.com/astrale-os/cli/issues/496)) ([64c5a47](https://github.com/astrale-os/cli/commit/64c5a47c382c2e4ebe045ad148b8d2f521bc5fd1))

## [1.0.0-beta.108](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.107...cli/v1.0.0-beta.108) (2026-09-16)


### Bug Fixes

* **admin:** select usable fleets and pin instance creation retries ([#492](https://github.com/astrale-os/cli/issues/492)) ([ebd997b](https://github.com/astrale-os/cli/commit/ebd997bde4b276b2839d29390d6c99eedace8f18))
* **lib:** require an explicit choice between usable fleets ([#493](https://github.com/astrale-os/cli/issues/493)) ([2e31ee3](https://github.com/astrale-os/cli/commit/2e31ee3bec9e277f393deb1337c4e28a4bdb86b3))
* **lib:** share one credential across concurrent View token requests ([#489](https://github.com/astrale-os/cli/issues/489)) ([56a3db0](https://github.com/astrale-os/cli/commit/56a3db05f4d59124950079fc42221ae1a08f541d))

## [1.0.0-beta.107](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.106...cli/v1.0.0-beta.107) (2026-09-16)


### Bug Fixes

* **ci:** build macOS binaries with valid signatures using Bun 1.4.2 ([#487](https://github.com/astrale-os/cli/issues/487)) ([dec83ae](https://github.com/astrale-os/cli/commit/dec83ae25f60d7fe81a24026c8256fcfd20573dc))

## [1.0.0-beta.106](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.105...cli/v1.0.0-beta.106) (2026-09-15)


### Bug Fixes

* **viewer:** preserve installed View host requirements ([#485](https://github.com/astrale-os/cli/issues/485)) ([c8042c4](https://github.com/astrale-os/cli/commit/c8042c42d15249b3bab967e675b499d17f799c30))

## [1.0.0-beta.105](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.104...cli/v1.0.0-beta.105) (2026-09-14)


### Bug Fixes

* **catalog:** resolve default Fleet from caller-visible nodes ([#482](https://github.com/astrale-os/cli/issues/482)) ([b9f2cc0](https://github.com/astrale-os/cli/commit/b9f2cc059ca54c838574166066b15c92167b62d9))

## [1.0.0-beta.104](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.103...cli/v1.0.0-beta.104) (2026-09-14)


### Features

* **fleet:** scope existing commands with minimal path selection ([#463](https://github.com/astrale-os/cli/issues/463)) ([aeefa24](https://github.com/astrale-os/cli/commit/aeefa24e128bffe17fa42d605649dbcb81202d05))


### Bug Fixes

* **studio:** label implemented inherited contract methods ([#478](https://github.com/astrale-os/cli/issues/478)) ([ccd9209](https://github.com/astrale-os/cli/commit/ccd920901602467b17ee2374854e14a8268e95ce))

## [1.0.0-beta.103](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.102...cli/v1.0.0-beta.103) (2026-09-11)


### Features

* **viewer:** grant published external navigation requirements ([#479](https://github.com/astrale-os/cli/issues/479)) ([cd3844a](https://github.com/astrale-os/cli/commit/cd3844a590e63bb6e3c6ea729304580ad52f9fcb))

## [1.0.0-beta.102](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.101...cli/v1.0.0-beta.102) (2026-09-10)


### Bug Fixes

* **commands:** retain create operation diagnostics ([#476](https://github.com/astrale-os/cli/issues/476)) ([d34b993](https://github.com/astrale-os/cli/commit/d34b99334f6e1f36ebad5467e4369d9d2cab3aec))

## [1.0.0-beta.101](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.100...cli/v1.0.0-beta.101) (2026-09-10)


### Bug Fixes

* **commands:** align create operation admission with Admin ([#474](https://github.com/astrale-os/cli/issues/474)) ([8719cf0](https://github.com/astrale-os/cli/commit/8719cf0be5ec0ef1573892d12921083a9dabb990))

## [1.0.0-beta.100](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.99...cli/v1.0.0-beta.100) (2026-09-10)


### Features

* **commands:** support durable instance create recovery ([#472](https://github.com/astrale-os/cli/issues/472)) ([2414283](https://github.com/astrale-os/cli/commit/241428337eb046f47ee7a7841aebd60a41a70ca7))

## [1.0.0-beta.99](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.98...cli/v1.0.0-beta.99) (2026-09-10)


### Features

* **ci:** unify local and cloud setup ([#461](https://github.com/astrale-os/cli/issues/461)) ([60ec8fb](https://github.com/astrale-os/cli/commit/60ec8fb66c06a2bd4618dba8652672b73e497835))


### Bug Fixes

* **cli:** describe the exact qualified method owner ([#459](https://github.com/astrale-os/cli/issues/459)) ([6d1acde](https://github.com/astrale-os/cli/commit/6d1acde2fd4e82fa25acabd2eb931190c71ab67a))
* **commands:** explain method dispatch mismatches ([#465](https://github.com/astrale-os/cli/issues/465)) ([3124dc2](https://github.com/astrale-os/cli/commit/3124dc2da2ff8a5edfe2a37f60516754f9fb3ced))
* **commands:** explain unavailable graph reads ([#467](https://github.com/astrale-os/cli/issues/467)) ([dafeb93](https://github.com/astrale-os/cli/commit/dafeb9366871fc8336e442ea68cd78cdd584cc61))
* **commands:** introspect qualified methods on ID receivers ([#466](https://github.com/astrale-os/cli/issues/466)) ([5598645](https://github.com/astrale-os/cli/commit/559864559d6a11d48222dc2bddcee21b48107f16))
* **commands:** preserve domain catalog failure diagnostics ([#455](https://github.com/astrale-os/cli/issues/455)) ([08008f4](https://github.com/astrale-os/cli/commit/08008f446add7ad848f70605e319e3a7d5580391))
* **deps:** consume the Worker-safe SDK 0.5.0-beta.136 ([#462](https://github.com/astrale-os/cli/issues/462)) ([d40a1e3](https://github.com/astrale-os/cli/commit/d40a1e3422d5e84a393d554e28b1ae6c8762b9f8))
* **instance:** clean up matching bookmarks after deletion ([#458](https://github.com/astrale-os/cli/issues/458)) ([ff4cfa1](https://github.com/astrale-os/cli/commit/ff4cfa1b230447393e7d32a07871064a26d98771))
* **studio:** declare the fixtures' Cloudflare adapter dependency ([#464](https://github.com/astrale-os/cli/issues/464)) ([79a56cb](https://github.com/astrale-os/cli/commit/79a56cb233f2700976b85ba0c2aa6fcda87ace3e))

## [1.0.0-beta.98](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.97...cli/v1.0.0-beta.98) (2026-09-08)


### Bug Fixes

* **connection:** honor short timeouts for explicit credentials ([#453](https://github.com/astrale-os/cli/issues/453)) ([eb2fecd](https://github.com/astrale-os/cli/commit/eb2fecd156f13f753107d942eddad5863963edb6))

## [1.0.0-beta.97](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.96...cli/v1.0.0-beta.97) (2026-09-08)


### Features

* **ci:** adopt shared cloud agent setup for CLI ([#446](https://github.com/astrale-os/cli/issues/446)) ([e961111](https://github.com/astrale-os/cli/commit/e96111152301a53304edb1708f64e44ae245c1d4))


### Bug Fixes

* **commands:** canonicalize journal timestamp bounds ([#452](https://github.com/astrale-os/cli/issues/452)) ([5ed96ff](https://github.com/astrale-os/cli/commit/5ed96ffba863b51441c9a3bd953eea0770ce1e5c))
* **commands:** complete owner access during instance creation ([#432](https://github.com/astrale-os/cli/issues/432)) ([3947e44](https://github.com/astrale-os/cli/commit/3947e44df328b9c79b07bde7b1e6e2cf02765c27))
* **commands:** select callable principal for identity registration ([#436](https://github.com/astrale-os/cli/issues/436)) ([2c9d04d](https://github.com/astrale-os/cli/commit/2c9d04d3b930025fd85e3fb944cfa59f834ab2bf))
* **lib:** close View proxy streams with the local consumer ([#449](https://github.com/astrale-os/cli/issues/449)) ([f2c8020](https://github.com/astrale-os/cli/commit/f2c8020701a7e40b851cadbc82a2fb5a2043cf94))

## [1.0.0-beta.96](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.95...cli/v1.0.0-beta.96) (2026-09-08)


### Bug Fixes

* **lib:** replace existing agent skill directories automatically ([#442](https://github.com/astrale-os/cli/issues/442)) ([c010817](https://github.com/astrale-os/cli/commit/c01081719bf8575fba5bb47a9e8e7dd326e7f023))

## [1.0.0-beta.95](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.94...cli/v1.0.0-beta.95) (2026-09-08)


### Bug Fixes

* **studio:** align Shell with the contractual Method SDK ([#440](https://github.com/astrale-os/cli/issues/440)) ([0599dc9](https://github.com/astrale-os/cli/commit/0599dc9000ab0e78d4fba35e9382a5c5bede326e))

## [1.0.0-beta.94](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.93...cli/v1.0.0-beta.94) (2026-09-08)


### Features

* **studio:** distinguish Method contracts from local execution ([#424](https://github.com/astrale-os/cli/issues/424)) ([9043e0c](https://github.com/astrale-os/cli/commit/9043e0c897fc40d24a2797554791438824e4ccfb))


### Bug Fixes

* align Studio project discovery and update CLI tooling ([#438](https://github.com/astrale-os/cli/issues/438)) ([7509d76](https://github.com/astrale-os/cli/commit/7509d76e32523dec0a04b8c8cae2df7c83e514db))

## [1.0.0-beta.93](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.92...cli/v1.0.0-beta.93) (2026-09-07)


### Bug Fixes

* **view:** scope credentials to the mounted domain ([#433](https://github.com/astrale-os/cli/issues/433)) ([dcef73e](https://github.com/astrale-os/cli/commit/dcef73e9ecbab2f61970a4aa02432035cd6b0f48))

## [1.0.0-beta.92](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.91...cli/v1.0.0-beta.92) (2026-09-07)


### Bug Fixes

* **call:** exchange through the installed callable domain ([#430](https://github.com/astrale-os/cli/issues/430)) ([532c14c](https://github.com/astrale-os/cli/commit/532c14c7cec40b9dcd63ea420bf99cf4732b2681))

## [1.0.0-beta.91](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.90...cli/v1.0.0-beta.91) (2026-09-07)


### Bug Fixes

* **instance:** admit current invitation lifecycle states ([#428](https://github.com/astrale-os/cli/issues/428)) ([87b1b57](https://github.com/astrale-os/cli/commit/87b1b5731ceabbf390673423314f2e7687b226d9))

## [1.0.0-beta.90](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.89...cli/v1.0.0-beta.90) (2026-09-07)


### Bug Fixes

* **commands:** scope key registrations to the Kernel issuer ([#425](https://github.com/astrale-os/cli/issues/425)) ([6f1a4aa](https://github.com/astrale-os/cli/commit/6f1a4aaff64a697d64becea996b2509fd947cdd1))

## [1.0.0-beta.89](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.88...cli/v1.0.0-beta.89) (2026-09-07)


### ⚠ BREAKING CHANGES

* **call:** qualify method targets and inspect abstract inheritance ([#413](https://github.com/astrale-os/cli/issues/413))

### Features

* **call:** qualify method targets and inspect abstract inheritance ([#413](https://github.com/astrale-os/cli/issues/413)) ([245a0d3](https://github.com/astrale-os/cli/commit/245a0d310b9c100d9b22aec316537019a4bf946c))
* **commands:** switch allowed View identities with a full reload ([#416](https://github.com/astrale-os/cli/issues/416)) ([d689eb8](https://github.com/astrale-os/cli/commit/d689eb8b1c85f49deccb2b9746844169ae4a0a43))


### Bug Fixes

* **lib:** use caller-scoped Domain exchange for managed views ([#421](https://github.com/astrale-os/cli/issues/421)) ([fda6ea1](https://github.com/astrale-os/cli/commit/fda6ea12cebb47e49668e923c1d3443df84dd8ee))

## [1.0.0-beta.88](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.87...cli/v1.0.0-beta.88) (2026-09-06)


### ⚠ BREAKING CHANGES

* **commands:** register existing Identity nodes without provisioning ([#418](https://github.com/astrale-os/cli/issues/418))

### Features

* **commands:** register existing Identity nodes without provisioning ([#418](https://github.com/astrale-os/cli/issues/418)) ([1ec2033](https://github.com/astrale-os/cli/commit/1ec203352415780bb6e0387e3a40569a8a0732f8))

## [1.0.0-beta.87](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.86...cli/v1.0.0-beta.87) (2026-09-05)


### Features

* **commands:** display and simulate sameNode policies in Studio ([#414](https://github.com/astrale-os/cli/issues/414)) ([a0c6a70](https://github.com/astrale-os/cli/commit/a0c6a70f69e8daf1224a1e38e87cc9b9b0bfdbe6))

## [1.0.0-beta.86](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.85...cli/v1.0.0-beta.86) (2026-09-05)


### Bug Fixes

* **commands:** keep kernel operations in operator tooling ([#405](https://github.com/astrale-os/cli/issues/405)) ([7d222f7](https://github.com/astrale-os/cli/commit/7d222f7205a5b54b9fc6c386358c83475d7e96ae))
* ship single-binary CLI releases without a tunnel companion ([#407](https://github.com/astrale-os/cli/issues/407)) ([104e7d5](https://github.com/astrale-os/cli/commit/104e7d51fb8f11c497a86ab5de2ea9a138c265b1))

## [1.0.0-beta.85](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.84...cli/v1.0.0-beta.85) (2026-09-05)


### Bug Fixes

* **deps:** consume released HTTP service error handling ([#409](https://github.com/astrale-os/cli/issues/409)) ([6ed123c](https://github.com/astrale-os/cli/commit/6ed123cc00df9480daf12111b3317108efd9f807))

## [1.0.0-beta.84](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.83...cli/v1.0.0-beta.84) (2026-09-05)


### Bug Fixes

* **commands:** expose uninstall operation recovery ([#406](https://github.com/astrale-os/cli/issues/406)) ([d50688e](https://github.com/astrale-os/cli/commit/d50688ef7a3e0905c84c1271b53e19cedbdb5d64))

## [1.0.0-beta.83](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.82...cli/v1.0.0-beta.83) (2026-09-04)


### Bug Fixes

* **connection:** resolve [@self](https://github.com/self) as the selected caller ([#403](https://github.com/astrale-os/cli/issues/403)) ([58a0628](https://github.com/astrale-os/cli/commit/58a0628452c5157d13d7394d658c9e9acbc179c3))

## [1.0.0-beta.82](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.81...cli/v1.0.0-beta.82) (2026-09-04)


### Bug Fixes

* **commands:** preserve caller for direct lifecycle ([#401](https://github.com/astrale-os/cli/issues/401)) ([fbd77d7](https://github.com/astrale-os/cli/commit/fbd77d7d463bee296dfc9e5a2b4ee54639922411))

## [1.0.0-beta.81](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.80...cli/v1.0.0-beta.81) (2026-09-04)


### Features

* **commands:** support multi-domain destructive uninstall ([#399](https://github.com/astrale-os/cli/issues/399)) ([a080abb](https://github.com/astrale-os/cli/commit/a080abbaf7e2d871617d3bf657989e128559ab59))

## [1.0.0-beta.80](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.79...cli/v1.0.0-beta.80) (2026-09-04)


### Bug Fixes

* **view:** admit installed iframe requirements ([#397](https://github.com/astrale-os/cli/issues/397)) ([5d2cddd](https://github.com/astrale-os/cli/commit/5d2cddd58fdd8f425482cfbdb0f35dcba1290073))

## [1.0.0-beta.79](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.78...cli/v1.0.0-beta.79) (2026-09-03)


### Features

* **lib:** expose Admin client session ([#374](https://github.com/astrale-os/cli/issues/374)) ([f8d91a6](https://github.com/astrale-os/cli/commit/f8d91a6bdf77b297d0e1813d9654ef1cab887baa))


### Bug Fixes

* **lib:** resume admin provisioning operations ([#395](https://github.com/astrale-os/cli/issues/395)) ([8cd6907](https://github.com/astrale-os/cli/commit/8cd6907096923b34a95b771a7f6b198b29ef0f31))

## [1.0.0-beta.78](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.77...cli/v1.0.0-beta.78) (2026-09-03)


### Bug Fixes

* **studio:** make updates an explicit restart workflow ([#392](https://github.com/astrale-os/cli/issues/392)) ([62ee37b](https://github.com/astrale-os/cli/commit/62ee37b14600561e02d0b6386065e2e7befbcff1))
* **studio:** target new-domain creation briefs ([#390](https://github.com/astrale-os/cli/issues/390)) ([e038d0a](https://github.com/astrale-os/cli/commit/e038d0a837f229528c5f5e5904b36f683ee96260))


### Performance Improvements

* **commands:** remove CLI startup from Studio views ([#393](https://github.com/astrale-os/cli/issues/393)) ([a0b3a82](https://github.com/astrale-os/cli/commit/a0b3a8226631e45deb97e7a2c9099aa6036d5890))
* **studio:** memoize command palette index ([#389](https://github.com/astrale-os/cli/issues/389)) ([441b166](https://github.com/astrale-os/cli/commit/441b1661fa337bc4d916f8372ecf5262d4bf0cea))

## [1.0.0-beta.77](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.76...cli/v1.0.0-beta.77) (2026-09-03)


### Bug Fixes

* **studio:** keep comment target outlines visible ([#384](https://github.com/astrale-os/cli/issues/384)) ([06908ad](https://github.com/astrale-os/cli/commit/06908adbe570458c0082353e85fed3832f841fba))
* **studio:** keep startup loading responsive ([#387](https://github.com/astrale-os/cli/issues/387)) ([6eec91b](https://github.com/astrale-os/cli/commit/6eec91ba5669b70b7412e5b09471ffc47f1c1c39))
* **studio:** make comment entries immutable ([#386](https://github.com/astrale-os/cli/issues/386)) ([74fd64c](https://github.com/astrale-os/cli/commit/74fd64cb75658707b25cd73a5e6fe9eb2c6adb46))
* **studio:** show the caret in the new-domain name field ([#388](https://github.com/astrale-os/cli/issues/388)) ([a865502](https://github.com/astrale-os/cli/commit/a865502d7c36c0ddf6e83f41ac679cb3883be66f))

## [1.0.0-beta.76](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.75...cli/v1.0.0-beta.76) (2026-09-03)


### Bug Fixes

* **commands:** open installed domain views in studio ([#376](https://github.com/astrale-os/cli/issues/376)) ([0bd30b8](https://github.com/astrale-os/cli/commit/0bd30b85a51a86d1f6f2901adb3bf24ce0260e2a))
* **studio:** clamp class descriptions ([#381](https://github.com/astrale-os/cli/issues/381)) ([3f77317](https://github.com/astrale-os/cli/commit/3f77317c6886abfb143693ab05362e7062892494))
* **studio:** keep anatomy aligned with bundle retries ([#383](https://github.com/astrale-os/cli/issues/383)) ([eb182cd](https://github.com/astrale-os/cli/commit/eb182cd63433276c6c064be10f8465a8d3ed434b))
* **studio:** keep comment targets visible while composing ([#380](https://github.com/astrale-os/cli/issues/380)) ([4375b0b](https://github.com/astrale-os/cli/commit/4375b0b687102d6733056185c3f60f34f49e9606))
* **studio:** keep domain visibility updates on canvas ([#382](https://github.com/astrale-os/cli/issues/382)) ([1b23577](https://github.com/astrale-os/cli/commit/1b23577e9e3fc831979d823769cba97e90542939))
* **studio:** report readiness after indexing ([#378](https://github.com/astrale-os/cli/issues/378)) ([592322b](https://github.com/astrale-os/cli/commit/592322b5da2ed6d0f4622e783997d36bfc9ddc52))

## [1.0.0-beta.75](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.74...cli/v1.0.0-beta.75) (2026-09-03)


### Bug Fixes

* **commands:** bound Admin inventory recovery ([#372](https://github.com/astrale-os/cli/issues/372)) ([02e6ac9](https://github.com/astrale-os/cli/commit/02e6ac96c4bd4b74b4a2e679a16dc01d465b5adf))

## [1.0.0-beta.74](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.73...cli/v1.0.0-beta.74) (2026-09-03)


### Bug Fixes

* **host:** make viewer shell accessible ([#370](https://github.com/astrale-os/cli/issues/370)) ([3a7e54a](https://github.com/astrale-os/cli/commit/3a7e54ad4ed855e08507bb5a075152e1f031f95b))

## [1.0.0-beta.73](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.72...cli/v1.0.0-beta.73) (2026-09-03)


### Bug Fixes

* **templates:** teach View authority boundaries ([#368](https://github.com/astrale-os/cli/issues/368)) ([d4630ee](https://github.com/astrale-os/cli/commit/d4630eed7d7066641b10ea671e9f7cf61d729e00))

## [1.0.0-beta.72](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.71...cli/v1.0.0-beta.72) (2026-09-03)


### Bug Fixes

* **commands:** preserve caller for nested credentials ([#366](https://github.com/astrale-os/cli/issues/366)) ([b256678](https://github.com/astrale-os/cli/commit/b25667818e91010d0ea334c2efce6213fafb84c7))

## [1.0.0-beta.71](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.70...cli/v1.0.0-beta.71) (2026-09-02)


### Bug Fixes

* **commands:** retry transient inventory backend failures ([#364](https://github.com/astrale-os/cli/issues/364)) ([12cd96d](https://github.com/astrale-os/cli/commit/12cd96d8f94a6961ccf0515770dcc3b19e97122c))

## [1.0.0-beta.70](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.69...cli/v1.0.0-beta.70) (2026-09-02)


### Features

* **studio:** inspect and evaluate dataset policies ([#358](https://github.com/astrale-os/cli/issues/358)) ([35cba1e](https://github.com/astrale-os/cli/commit/35cba1ef3d98903bf026587c29ff90ae694b249a))
* **studio:** make agent workflow workspace-wide ([#362](https://github.com/astrale-os/cli/issues/362)) ([185fa37](https://github.com/astrale-os/cli/commit/185fa3798cb0a5fbdbd137c45b42d0449c6495cc))
* **studio:** refine class inheritance visualization ([#361](https://github.com/astrale-os/cli/issues/361)) ([cbdca66](https://github.com/astrale-os/cli/commit/cbdca662ea0dfdcd2dc1ef2a3d3d383dc6d8ca38))
* **studio:** streamline class member details ([#360](https://github.com/astrale-os/cli/issues/360)) ([58eac3e](https://github.com/astrale-os/cli/commit/58eac3ec351f5dcd4c75d4f1b3d4f177412684f7))

## [1.0.0-beta.69](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.68...cli/v1.0.0-beta.69) (2026-09-02)


### Features

* **instance:** import managed root identity ([#354](https://github.com/astrale-os/cli/issues/354)) ([11248b1](https://github.com/astrale-os/cli/commit/11248b198326a4b9ac0d4370267e2eac74e5eec3))


### Bug Fixes

* **lib:** shorten studio module labels ([#355](https://github.com/astrale-os/cli/issues/355)) ([33ff547](https://github.com/astrale-os/cli/commit/33ff547e8257a0497929dbd7e12c36472cd8e256))
* **studio:** let a long agent answer scroll inside the floating dock ([#357](https://github.com/astrale-os/cli/issues/357)) ([c0059e7](https://github.com/astrale-os/cli/commit/c0059e71640979697d6b37cafbd7703aa0acf792))

## [1.0.0-beta.68](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.67...cli/v1.0.0-beta.68) (2026-09-02)


### Features

* **studio:** find a relationship on the canvas, and comment on a domain ([#350](https://github.com/astrale-os/cli/issues/350)) ([bc1ab14](https://github.com/astrale-os/cli/commit/bc1ab14f90b8a9af10bec8bdfbe29ac588173ebf))
* **studio:** render project Datasets and migrate configs to defineProject ([#352](https://github.com/astrale-os/cli/issues/352)) ([39a061a](https://github.com/astrale-os/cli/commit/39a061a7c7e3719cd5eded996733fac021a6e284))

## [1.0.0-beta.67](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.66...cli/v1.0.0-beta.67) (2026-09-02)


### Features

* **studio:** name the running model before the chat is opened ([#346](https://github.com/astrale-os/cli/issues/346)) ([368ae56](https://github.com/astrale-os/cli/commit/368ae566ef4c305bdb885670e4b1357134802205))
* **studio:** open a new domain from a chat composer ([#348](https://github.com/astrale-os/cli/issues/348)) ([33eff69](https://github.com/astrale-os/cli/commit/33eff69c7f156a60cda84058d5563c7a6a9cd319))
* **studio:** show active agent in bottom dock ([#347](https://github.com/astrale-os/cli/issues/347)) ([dc8872f](https://github.com/astrale-os/cli/commit/dc8872f8354238dcd278ef5fe149261575e60956))


### Bug Fixes

* **auth:** extend local operator credentials ([c8384f9](https://github.com/astrale-os/cli/commit/c8384f98c41c51407ec16f734bb78df3e7bba706))
* **commands:** list views without browser engine ([#344](https://github.com/astrale-os/cli/issues/344)) ([7977f45](https://github.com/astrale-os/cli/commit/7977f45461757c1d0cf5136c163f2d9b265daf3a))
* **studio:** open on an agent this machine has ([#345](https://github.com/astrale-os/cli/issues/345)) ([956cc6d](https://github.com/astrale-os/cli/commit/956cc6d5cc1614df4bdc435d7212ae7aeaa4e7bc))
* **studio:** scaffold on the SDK generation Studio can read ([#349](https://github.com/astrale-os/cli/issues/349)) ([473d3b7](https://github.com/astrale-os/cli/commit/473d3b75ed093ff24a1487f1e491355bd95959d9))

## [1.0.0-beta.66](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.65...cli/v1.0.0-beta.66) (2026-09-01)


### Features

* **studio:** clarify agent connection and queue feedback ([#340](https://github.com/astrale-os/cli/issues/340)) ([1214c67](https://github.com/astrale-os/cli/commit/1214c6779f4f9afdc98b37c69024ae2a3e2a28e8))

## [1.0.0-beta.65](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.64...cli/v1.0.0-beta.65) (2026-09-01)


### Features

* **studio:** one checkbox per domain, and every dependency drawn ([#338](https://github.com/astrale-os/cli/issues/338)) ([062dec8](https://github.com/astrale-os/cli/commit/062dec8a902df7e07fd256e24d821c8c63b87a4c))
* **studio:** read the rail as one tree and drop the count badges ([#336](https://github.com/astrale-os/cli/issues/336)) ([7f6a9dc](https://github.com/astrale-os/cli/commit/7f6a9dc99d882dc427f7794a6275c16116709d11))


### Performance Improvements

* **studio:** serve the workspace while indexing ([#339](https://github.com/astrale-os/cli/issues/339)) ([021491c](https://github.com/astrale-os/cli/commit/021491c26a16b3e7fe3d9dc8f7d6cf7769f12202))

## [1.0.0-beta.64](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.63...cli/v1.0.0-beta.64) (2026-09-01)


### ⚠ BREAKING CHANGES

* adopt unified Domain functions layer ([#329](https://github.com/astrale-os/cli/issues/329))

### Features

* adopt unified Domain functions layer ([#329](https://github.com/astrale-os/cli/issues/329)) ([c778ed6](https://github.com/astrale-os/cli/commit/c778ed618ca1a54b6b259b53a45bfe038f9efa07))

## [1.0.0-beta.63](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.62...cli/v1.0.0-beta.63) (2026-09-01)


### Features

* **studio:** count the threads on the composer, and start in the floating dock ([#334](https://github.com/astrale-os/cli/issues/334)) ([5a9c6fd](https://github.com/astrale-os/cli/commit/5a9c6fdeff305d0d47e3253a73c3d9a6577ac21e))


### Bug Fixes

* **studio:** resolve domain imports in standalone extractor ([#332](https://github.com/astrale-os/cli/issues/332)) ([7954dd3](https://github.com/astrale-os/cli/commit/7954dd392801ed90de3f7b3902aef25706f68773))

## [1.0.0-beta.62](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.61...cli/v1.0.0-beta.62) (2026-09-01)


### Features

* **lib:** one rule for terminal interactivity, and a loader for every wait ([#327](https://github.com/astrale-os/cli/issues/327)) ([9b5cff7](https://github.com/astrale-os/cli/commit/9b5cff7b99c9803e19591dcf0083169068fb0e95))
* **studio:** a domains rail, and a canvas that no longer has a favourite ([#328](https://github.com/astrale-os/cli/issues/328)) ([b58d255](https://github.com/astrale-os/cli/commit/b58d255ca7cb267f1d06005e9c026adaaa52b5ce))
* **studio:** float the bottom agent dock and grow it out of its own bar ([#331](https://github.com/astrale-os/cli/issues/331)) ([8a54c1d](https://github.com/astrale-os/cli/commit/8a54c1d5fc04a2046954c4ef19ae92683a3568db))
* **studio:** one preferred model, and reasoning where you send the message ([#325](https://github.com/astrale-os/cli/issues/325)) ([2553a06](https://github.com/astrale-os/cli/commit/2553a063ff3e417f936a410320bc33f3db74d6b8))
* **studio:** queue a message behind the turn that is already running ([#330](https://github.com/astrale-os/cli/issues/330)) ([66c0ce5](https://github.com/astrale-os/cli/commit/66c0ce51d9040e708b707f70e73b241ef23b13ba))

## [1.0.0-beta.61](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.60...cli/v1.0.0-beta.61) (2026-09-01)


### Features

* **studio:** rework the agent panel and finish the ACP consolidation ([#323](https://github.com/astrale-os/cli/issues/323)) ([6a29fd8](https://github.com/astrale-os/cli/commit/6a29fd85a1705ce1440532328331f6fdf96cc742))

## [1.0.0-beta.60](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.59...cli/v1.0.0-beta.60) (2026-08-31)


### Bug Fixes

* **skills:** make Domain authoring guidance executable ([#321](https://github.com/astrale-os/cli/issues/321)) ([73e100c](https://github.com/astrale-os/cli/commit/73e100c73eb4fef9fb66dc2c5b09ea02176e26d3))

## [1.0.0-beta.59](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.58...cli/v1.0.0-beta.59) (2026-08-31)


### Features

* **commands:** show progress during self-update ([#319](https://github.com/astrale-os/cli/issues/319)) ([8dd5b02](https://github.com/astrale-os/cli/commit/8dd5b02e32c0eaa295b157888ab52d604352d52c))
* **studio:** route local agents through ACP ([#320](https://github.com/astrale-os/cli/issues/320)) ([3918136](https://github.com/astrale-os/cli/commit/391813606777bf5a696d5bc58ad1d4f41ec816ea))


### Bug Fixes

* **auth:** reject widened Domain exchange grants ([#316](https://github.com/astrale-os/cli/issues/316)) ([dfa02f8](https://github.com/astrale-os/cli/commit/dfa02f84a3a2a9594c4639703e461b2ea987ddfb))

## [1.0.0-beta.58](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.57...cli/v1.0.0-beta.58) (2026-08-30)


### Bug Fixes

* **deps:** consume Zod-coherent SDK cohort ([#315](https://github.com/astrale-os/cli/issues/315)) ([cfea683](https://github.com/astrale-os/cli/commit/cfea6836c57649ae96a358f82acc1cfecda7428b))
* **skills:** teach function and authority requirements ([#313](https://github.com/astrale-os/cli/issues/313)) ([974c57e](https://github.com/astrale-os/cli/commit/974c57ecc0b2322c29dd18296bd2873462ede643))

## [1.0.0-beta.57](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.56...cli/v1.0.0-beta.57) (2026-08-30)


### Bug Fixes

* **skills:** require public callable execution ([#311](https://github.com/astrale-os/cli/issues/311)) ([c11e844](https://github.com/astrale-os/cli/commit/c11e84480642a05310f4cf6678244fb24344fabb))


### Performance Improvements

* accelerate managed instance authentication ([#309](https://github.com/astrale-os/cli/issues/309)) ([d98b305](https://github.com/astrale-os/cli/commit/d98b3059f52cb966b9f300f02cc137b1162ea705))

## [1.0.0-beta.56](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.55...cli/v1.0.0-beta.56) (2026-08-30)


### Bug Fixes

* render ordinary call dry runs offline ([#306](https://github.com/astrale-os/cli/issues/306)) ([e75d6f6](https://github.com/astrale-os/cli/commit/e75d6f615aca450c90874933ea348c5bb289c54a))
* teach Domain graph authority requirements ([#308](https://github.com/astrale-os/cli/issues/308)) ([586303d](https://github.com/astrale-os/cli/commit/586303d1b9574fe6c25a963f24a5d25a99f5ee59))

## [1.0.0-beta.55](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.54...cli/v1.0.0-beta.55) (2026-08-30)


### Features

* **instance:** include retired instances in ordinary list ([#293](https://github.com/astrale-os/cli/issues/293)) ([e91cdd8](https://github.com/astrale-os/cli/commit/e91cdd88edb337422f7b0d4c6e51eb8ad2dfbc70))


### Bug Fixes

* admit trusted Domain exchange unions ([#304](https://github.com/astrale-os/cli/issues/304)) ([56f09a0](https://github.com/astrale-os/cli/commit/56f09a0d76e6705f4ba098c73645a23c80b2452c))
* **instance:** omit inactive inventory option ([#301](https://github.com/astrale-os/cli/issues/301)) ([9deb824](https://github.com/astrale-os/cli/commit/9deb8245a141ea854313ab83216cc6be7df66764))
* refresh CLI schema decoder cohort ([#303](https://github.com/astrale-os/cli/issues/303)) ([59c070a](https://github.com/astrale-os/cli/commit/59c070a48e961bbb5acfdb6838cdea8ed0c6047d))
* resolve managed Shell token exchange automatically ([#302](https://github.com/astrale-os/cli/issues/302)) ([a96d839](https://github.com/astrale-os/cli/commit/a96d839598034df37780bf7fee9a286801d566b3))

## [1.0.0-beta.54](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.53...cli/v1.0.0-beta.54) (2026-08-29)


### Features

* **commands:** submit UI requests through the Domain ([#297](https://github.com/astrale-os/cli/issues/297)) ([80a495c](https://github.com/astrale-os/cli/commit/80a495c654ae6392e09415568b241b307e03b54f))

## [1.0.0-beta.53](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.52...cli/v1.0.0-beta.53) (2026-08-29)


### Features

* **studio:** remove Property visibility from canonical V1 projection ([#291](https://github.com/astrale-os/cli/issues/291)) ([b575869](https://github.com/astrale-os/cli/commit/b57586950f57a7d7bcc677f2e50bbe6d073ecdf5))

## [1.0.0-beta.52](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.51...cli/v1.0.0-beta.52) (2026-08-29)


### Features

* **ui:** add request draft command ([#294](https://github.com/astrale-os/cli/issues/294)) ([f3492b8](https://github.com/astrale-os/cli/commit/f3492b8b34f4e9b0bd233b23504537b46cd5cefc))

## [1.0.0-beta.51](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.50...cli/v1.0.0-beta.51) (2026-08-28)


### Features

* add invitation lifecycle status ([#288](https://github.com/astrale-os/cli/issues/288)) ([eda0635](https://github.com/astrale-os/cli/commit/eda06356122f02b06520e8fa30f0211c5d605aa9))

## [1.0.0-beta.50](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.49...cli/v1.0.0-beta.50) (2026-08-28)


### Bug Fixes

* **commands:** keep source Studio updates non-fatal ([#280](https://github.com/astrale-os/cli/issues/280)) ([5a56c19](https://github.com/astrale-os/cli/commit/5a56c19da1063b19e9d173b74a9a0153c869ee61))
* fit an object's properties on one line each in Studio ([#284](https://github.com/astrale-os/cli/issues/284)) ([7fa9e7c](https://github.com/astrale-os/cli/commit/7fa9e7ca1fef1ba294f477c0512fa4f682185f82))
* let a box follow the node dragged past its edge, and the frame follow the box ([#279](https://github.com/astrale-os/cli/issues/279)) ([6169bd7](https://github.com/astrale-os/cli/commit/6169bd7d2f79acd3553e129bd80ce964c21228f5))
* **studio:** hide resolved comments ([#282](https://github.com/astrale-os/cli/issues/282)) ([f0cb3e1](https://github.com/astrale-os/cli/commit/f0cb3e115220c283fff56320d0c1db3991be962b))
* **studio:** put inheritance on the card, and stop the canvas chasing a selection ([#285](https://github.com/astrale-os/cli/issues/285)) ([d7aa0e2](https://github.com/astrale-os/cli/commit/d7aa0e2de606d89fecac14d8c5598e70d5d3870e))
* **studio:** refine workspace domain hierarchy ([#283](https://github.com/astrale-os/cli/issues/283)) ([0804be3](https://github.com/astrale-os/cli/commit/0804be3382a2433c56b6191d38e2718a5296ec0f))
* unselect on every click outside, and keep dimmed edge labels opaque ([#281](https://github.com/astrale-os/cli/issues/281)) ([220f7fe](https://github.com/astrale-os/cli/commit/220f7feea1a207ed814928e59ce91904ecb83a20))


### Performance Improvements

* **connection:** use exact exchange cache before source refresh ([#287](https://github.com/astrale-os/cli/issues/287)) ([f4528df](https://github.com/astrale-os/cli/commit/f4528df9058c83abef3796773356e9ff80fd7567))

## [1.0.0-beta.49](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.48...cli/v1.0.0-beta.49) (2026-08-28)


### Bug Fixes

* admit cloudflared build metadata in releases ([#278](https://github.com/astrale-os/cli/issues/278)) ([7ff1316](https://github.com/astrale-os/cli/commit/7ff1316bebbe7024897a649da6c089420b9adc54))
* mark domain boundaries on the canvas and restore the Settings gear ([#273](https://github.com/astrale-os/cli/issues/273)) ([82490be](https://github.com/astrale-os/cli/commit/82490be20dacafd63449a336506b2957ca6f4095))
* point comment threads at what they actually annotate ([#275](https://github.com/astrale-os/cli/issues/275)) ([e6f9369](https://github.com/astrale-os/cli/commit/e6f936981d7916dc32e716b0c2953a72d75abdf6))
* simplify Studio instance controls ([#277](https://github.com/astrale-os/cli/issues/277)) ([611eb80](https://github.com/astrale-os/cli/commit/611eb8075e810ad655471499dd57b4d3e418df73))

## [1.0.0-beta.48](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.47...cli/v1.0.0-beta.48) (2026-08-28)


### Features

* add seamless Domain development toolchain ([#241](https://github.com/astrale-os/cli/issues/241)) ([759b304](https://github.com/astrale-os/cli/commit/759b3045b4dfa30ebd9730622cbb9ced8b4fb57e))
* **instance:** add member invitation journey ([#261](https://github.com/astrale-os/cli/issues/261)) ([05415b7](https://github.com/astrale-os/cli/commit/05415b744babfa40cfa47f7832854f32ca2b3e1a))
* make session analyzer opt-in ([#262](https://github.com/astrale-os/cli/issues/262)) ([d907ad4](https://github.com/astrale-os/cli/commit/d907ad43c944f770afdd655bd56d5779262be0ce))
* make Studio canvas focus read as lift-and-fade ([#264](https://github.com/astrale-os/cli/issues/264)) ([63ce913](https://github.com/astrale-os/cli/commit/63ce91334c849cd5aed706de0a51e32a028dbcb1))
* promote Studio Core to a section and steady the canvas cursor ([#260](https://github.com/astrale-os/cli/issues/260)) ([25f4258](https://github.com/astrale-os/cli/commit/25f4258539fabb9ab02069341dee787a02fa2a9b))


### Bug Fixes

* **ci:** restore standalone-only CLI distribution ([#263](https://github.com/astrale-os/cli/issues/263)) ([27dbd49](https://github.com/astrale-os/cli/commit/27dbd49350bc965373bbe34036d6da737767c85e))
* give the canvas one cursor, with no exceptions ([#271](https://github.com/astrale-os/cli/issues/271)) ([8d9599b](https://github.com/astrale-os/cli/commit/8d9599b288eeb736f1b894c99a3d27812c12d2da))
* **instance:** return after sending invitations ([#265](https://github.com/astrale-os/cli/issues/265)) ([2fb5d78](https://github.com/astrale-os/cli/commit/2fb5d78cbc3ac1b9649ebdf906ac3b56cdf4a856))
* make a domain frame behave like the module box it resembles ([#267](https://github.com/astrale-os/cli/issues/267)) ([5f61581](https://github.com/astrale-os/cli/commit/5f61581f6e6598012dfe1ef793f57ee3fa937f5b))

## [1.0.0-beta.47](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.46...cli/v1.0.0-beta.47) (2026-08-28)


### Bug Fixes

* **release:** align standalone skill update qualification ([#258](https://github.com/astrale-os/cli/issues/258)) ([bdb2b23](https://github.com/astrale-os/cli/commit/bdb2b2394eb7c68cdbcaa3ebe76dfdbdd6c55433))
* **release:** restore standalone-only CLI distribution

## [1.0.0-beta.46](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.45...cli/v1.0.0-beta.46) (2026-08-28)


### Bug Fixes

* **cli:** harden idempotent admin recovery ([#257](https://github.com/astrale-os/cli/issues/257)) ([05c66c4](https://github.com/astrale-os/cli/commit/05c66c426334e3b0fd0149197645d7c1f6b51808))
* make skill onboarding tty-safe ([2b6b2b7](https://github.com/astrale-os/cli/commit/2b6b2b74a83892cbd44030a380bd2b265cf33341))

## [1.0.0-beta.45](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.44...cli/v1.0.0-beta.45) (2026-08-28)


### Bug Fixes

* **cli:** generate protocol-safe operation ids ([#254](https://github.com/astrale-os/cli/issues/254)) ([f38d09f](https://github.com/astrale-os/cli/commit/f38d09f55fb1fa450a8fac66c1c7233a6c56c077))

## [1.0.0-beta.44](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.43...cli/v1.0.0-beta.44) (2026-08-28)


### Bug Fixes

* **update:** pin the public npm registry ([#252](https://github.com/astrale-os/cli/issues/252)) ([b2c766a](https://github.com/astrale-os/cli/commit/b2c766a135789f7507fbbb729e5564b28898e19a))

## [1.0.0-beta.43](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.42...cli/v1.0.0-beta.43) (2026-08-28)


### Features

* **release:** restore public npm CLI distribution ([#249](https://github.com/astrale-os/cli/issues/249)) ([ec77818](https://github.com/astrale-os/cli/commit/ec778181974123205c8cca9046d34a4e7cf0ae57))


### Bug Fixes

* **release:** publish npm only on version manifest ([#251](https://github.com/astrale-os/cli/issues/251)) ([fb0df5b](https://github.com/astrale-os/cli/commit/fb0df5bffbcef7d2d108b4d25f5a1c9e4cecb861))

## [1.0.0-beta.42](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.41...cli/v1.0.0-beta.42) (2026-08-28)


### Performance Improvements

* **instance:** query native admin inventory ([#247](https://github.com/astrale-os/cli/issues/247)) ([6129553](https://github.com/astrale-os/cli/commit/6129553fb5b335ce600e8328eab5984bbff6d15f))

## [1.0.0-beta.41](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.40...cli/v1.0.0-beta.41) (2026-08-28)


### Features

* add ranked UI search command ([#244](https://github.com/astrale-os/cli/issues/244)) ([55c7cc2](https://github.com/astrale-os/cli/commit/55c7cc2b8d7f2c84cd663232c5688c1bc454f56c))

## [1.0.0-beta.40](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.39...cli/v1.0.0-beta.40) (2026-08-27)


### Bug Fixes

* **host:** refresh View source credentials before expiry ([#242](https://github.com/astrale-os/cli/issues/242)) ([39da860](https://github.com/astrale-os/cli/commit/39da86099df790bdf5a7a63e8e13e934f2183947))

## [1.0.0-beta.39](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.38...cli/v1.0.0-beta.39) (2026-08-27)


### Features

* polish Studio graph routing and harden runtime ([#238](https://github.com/astrale-os/cli/issues/238)) ([de74058](https://github.com/astrale-os/cli/commit/de74058f505b340d9fd3adbc186a953b8ac6c975))


### Bug Fixes

* align CLI with current SDK schema ([#240](https://github.com/astrale-os/cli/issues/240)) ([f0c6fa8](https://github.com/astrale-os/cli/commit/f0c6fa8066f19a6429c4e44bbfc96383860df3b3))

## [1.0.0-beta.38](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.37...cli/v1.0.0-beta.38) (2026-08-27)


### Bug Fixes

* make embedded asset builds reproducible ([#236](https://github.com/astrale-os/cli/issues/236)) ([fb0067c](https://github.com/astrale-os/cli/commit/fb0067c2e1037335c5eb70e4471d3356cf1c8e9f))

## [1.0.0-beta.37](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.36...cli/v1.0.0-beta.37) (2026-08-27)


### Features

* make Studio agent panel conversational ([#230](https://github.com/astrale-os/cli/issues/230)) ([83e6d24](https://github.com/astrale-os/cli/commit/83e6d2495893ce9ea9372239893b0d06e425bb43))


### Bug Fixes

* clarify identity registration prerequisites ([#232](https://github.com/astrale-os/cli/issues/232)) ([b257270](https://github.com/astrale-os/cli/commit/b257270b329aab9fb58fdbdd927a2c58acbd4fa1))
* make CLI release archives deterministic ([#233](https://github.com/astrale-os/cli/issues/233)) ([bb70472](https://github.com/astrale-os/cli/commit/bb70472d5e110d40d3d16d53ae7792d3894f3880))


### Performance Improvements

* **connection:** make exchange cache useful across commands ([#234](https://github.com/astrale-os/cli/issues/234)) ([bdd3ac0](https://github.com/astrale-os/cli/commit/bdd3ac0091fefad2088415eee7554d0ef16beec4))

## [1.0.0-beta.36](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.35...cli/v1.0.0-beta.36) (2026-08-27)


### Bug Fixes

* **lib:** distribute commit-bound current skills ([#226](https://github.com/astrale-os/cli/issues/226)) ([84c8fcb](https://github.com/astrale-os/cli/commit/84c8fcb4523e642d6ac63669bd0b0d8d9c2249ad))

## [1.0.0-beta.35](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.34...cli/v1.0.0-beta.35) (2026-08-27)


### Bug Fixes

* **ci:** verify standalone asset publication ([#223](https://github.com/astrale-os/cli/issues/223)) ([3361bee](https://github.com/astrale-os/cli/commit/3361bee5bf97b82edac86987e443a8719a0ebe99))

## [1.0.0-beta.34](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.33...cli/v1.0.0-beta.34) (2026-08-27)


### Bug Fixes

* **ci:** normalize embedded asset gzip ([#221](https://github.com/astrale-os/cli/issues/221)) ([16fbf75](https://github.com/astrale-os/cli/commit/16fbf751827b1632ab75c9d992279c85b0f21780))

## [1.0.0-beta.33](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.32...cli/v1.0.0-beta.33) (2026-08-27)


### Features

* refine Studio workspace and Application discovery ([#219](https://github.com/astrale-os/cli/issues/219)) ([33537bd](https://github.com/astrale-os/cli/commit/33537bd866b15238980f45cd6f0fa51aa1e7a292))
* ship standalone Studio and native skills ([#217](https://github.com/astrale-os/cli/issues/217)) ([18ba28b](https://github.com/astrale-os/cli/commit/18ba28bf30a781eabaed1e948b5d9a2f81c82dd2))


### Bug Fixes

* **identity:** adopt flat provision contract ([#220](https://github.com/astrale-os/cli/issues/220)) ([5839235](https://github.com/astrale-os/cli/commit/58392357854a352aba993b6221375e201358b75c))
* **issues:** target Project receiver API ([#213](https://github.com/astrale-os/cli/issues/213)) ([f82c761](https://github.com/astrale-os/cli/commit/f82c76113bf6d3e8487372d3c6c419ae17e68aec))

## [1.0.0-beta.32](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.31...cli/v1.0.0-beta.32) (2026-08-27)


### Bug Fixes

* **connection:** cover long invocation credential lifetime ([#216](https://github.com/astrale-os/cli/issues/216)) ([c93ae47](https://github.com/astrale-os/cli/commit/c93ae4754a19c3bb6de5305c4b757cf67ba7cb98))
* **skill:** require cross-domain capabilities ([#214](https://github.com/astrale-os/cli/issues/214)) ([535b8cb](https://github.com/astrale-os/cli/commit/535b8cb24f9554774903c24e09b948ad3deb06d0))

## [1.0.0-beta.31](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.30...cli/v1.0.0-beta.31) (2026-08-26)


### ⚠ BREAKING CHANGES

* **commands:** replace query --definition with --class ([#210](https://github.com/astrale-os/cli/issues/210))

### Features

* **commands:** replace query --definition with --class ([#210](https://github.com/astrale-os/cli/issues/210)) ([396ea14](https://github.com/astrale-os/cli/commit/396ea149b83f5de5ad669b75237f0d2ddf3be7c9))


### Bug Fixes

* pin and expose Astrale skill provenance ([#212](https://github.com/astrale-os/cli/issues/212)) ([205c957](https://github.com/astrale-os/cli/commit/205c957bc00df2fb01b7f2e7b16b6c480fa59956))

## [1.0.0-beta.30](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.29...cli/v1.0.0-beta.30) (2026-08-26)


### Bug Fixes

* **release:** use supported Node for publication checks ([#208](https://github.com/astrale-os/cli/issues/208)) ([db7c555](https://github.com/astrale-os/cli/commit/db7c5550f732d22f3caa304059285ad18aa568c3))

## [1.0.0-beta.29](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.28...cli/v1.0.0-beta.29) (2026-08-26)


### Features

* **commands:** bound browser profile cache and evict dormant profiles ([#204](https://github.com/astrale-os/cli/issues/204)) ([ad3f2ca](https://github.com/astrale-os/cli/commit/ad3f2cabf43f1aa2c2ea74140056cc42508a8594))
* **lib:** persist admitted session routes ([#207](https://github.com/astrale-os/cli/issues/207)) ([7196137](https://github.com/astrale-os/cli/commit/7196137cfe6728e1244e0f1d716450d4faae6648))
* **telemetry:** reduce an analyzed session to its durable artifacts ([#206](https://github.com/astrale-os/cli/issues/206)) ([db75a9e](https://github.com/astrale-os/cli/commit/db75a9e4277b652a106a241ee624256ceaf60c8a))

## [1.0.0-beta.28](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.27...cli/v1.0.0-beta.28) (2026-08-26)


### Features

* polish Studio workspace interface ([#203](https://github.com/astrale-os/cli/issues/203)) ([205a335](https://github.com/astrale-os/cli/commit/205a335c0908a970ee1a821ff08865cb348b8904))
* **skills:** add Astrale frontend design guidance ([#198](https://github.com/astrale-os/cli/issues/198)) ([88892d3](https://github.com/astrale-os/cli/commit/88892d34b910f4981558bdc1ed05dd425635f740))
* **telemetry:** bound the session store by age and size ([#200](https://github.com/astrale-os/cli/issues/200)) ([f33a4d8](https://github.com/astrale-os/cli/commit/f33a4d8df50b734f18cba99c23f09c9da5f7c862))


### Bug Fixes

* **commands:** accept `astrale session analyze` with no id ([#201](https://github.com/astrale-os/cli/issues/201)) ([d3b2160](https://github.com/astrale-os/cli/commit/d3b21601c50b530418bae392bb5613042e3698a3))


### Performance Improvements

* **telemetry:** scan the session store once, and cheaply ([#202](https://github.com/astrale-os/cli/issues/202)) ([4d713d3](https://github.com/astrale-os/cli/commit/4d713d32754aca95f3dc9b1085945234102a597d))

## [1.0.0-beta.27](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.26...cli/v1.0.0-beta.27) (2026-08-26)


### Bug Fixes

* **commands:** make skill updates self-healing ([#193](https://github.com/astrale-os/cli/issues/193)) ([4c47d36](https://github.com/astrale-os/cli/commit/4c47d3666682fae8139583ce61afaf9c385c6ce4))

## [1.0.0-beta.26](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.25...cli/v1.0.0-beta.26) (2026-08-26)


### Bug Fixes

* **ci:** authenticate channel release updates ([#191](https://github.com/astrale-os/cli/issues/191)) ([3239fb6](https://github.com/astrale-os/cli/commit/3239fb689d421bb074626babb58b2516bd015fb2))

## [1.0.0-beta.25](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.24...cli/v1.0.0-beta.25) (2026-08-26)


### Bug Fixes

* **ui:** tolerate GitHub API rate limits ([#189](https://github.com/astrale-os/cli/issues/189)) ([24cd8f2](https://github.com/astrale-os/cli/commit/24cd8f2697c89f0797b0510d143d29f02fb046b7))

## [1.0.0-beta.24](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.23...cli/v1.0.0-beta.24) (2026-08-26)


### Bug Fixes

* **ui:** resolve consumer registry targets ([#187](https://github.com/astrale-os/cli/issues/187)) ([cd16bd6](https://github.com/astrale-os/cli/commit/cd16bd6970670bc651fbfdb06782f43345810fe8))

## [1.0.0-beta.23](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.22...cli/v1.0.0-beta.23) (2026-08-26)


### Features

* **ui:** admit component registry items ([#186](https://github.com/astrale-os/cli/issues/186)) ([c956ccb](https://github.com/astrale-os/cli/commit/c956ccb1581ab3442243577c0b5ac22caf060b7a))


### Bug Fixes

* **cli:** align the published SDK and Shell cohort ([#184](https://github.com/astrale-os/cli/issues/184)) ([2f59091](https://github.com/astrale-os/cli/commit/2f59091d760cf3fe94d0b3e06b7f929aa85682af))
* remove retired View auth metadata ([#185](https://github.com/astrale-os/cli/issues/185)) ([0d1273d](https://github.com/astrale-os/cli/commit/0d1273d08eac1c929e578c7ed11f286e64d3c75f))
* **ui:** preserve development dependency ownership ([#182](https://github.com/astrale-os/cli/issues/182)) ([1ba4752](https://github.com/astrale-os/cli/commit/1ba4752519b6ad8bcecba2bab649d2798edf2cf4))

## [1.0.0-beta.22](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.21...cli/v1.0.0-beta.22) (2026-08-26)


### Bug Fixes

* **ui:** install released themes without alias remapping ([#180](https://github.com/astrale-os/cli/issues/180)) ([3d987c1](https://github.com/astrale-os/cli/commit/3d987c1825d46f0bd33dcc7b6858c2f1823cfda0))

## [1.0.0-beta.21](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.20...cli/v1.0.0-beta.21) (2026-08-26)


### Features

* **ui:** install consumer-owned themes ([#179](https://github.com/astrale-os/cli/issues/179)) ([d8c7f6d](https://github.com/astrale-os/cli/commit/d8c7f6d0f63b08cf4363690709b6e2f2f5211c31))


### Bug Fixes

* **view:** preserve narrow mounted viewport ([#177](https://github.com/astrale-os/cli/issues/177)) ([6754a26](https://github.com/astrale-os/cli/commit/6754a26d79ca3a2e7b74c02dc59a45e6e1f6cee1))

## [1.0.0-beta.20](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.19...cli/v1.0.0-beta.20) (2026-08-26)


### Features

* **view:** grant exact external navigation origins ([#174](https://github.com/astrale-os/cli/issues/174)) ([4cdb3c1](https://github.com/astrale-os/cli/commit/4cdb3c162a8121211b96bdfc43bc17220e9f1c16))


### Bug Fixes

* **commands:** ship standalone View runtime ([#175](https://github.com/astrale-os/cli/issues/175)) ([83c429f](https://github.com/astrale-os/cli/commit/83c429fa4ebb78d1cddc78b7e4387f664042acff))

## [1.0.0-beta.19](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.18...cli/v1.0.0-beta.19) (2026-08-26)


### Bug Fixes

* **commands:** preserve journal correlation evidence ([#172](https://github.com/astrale-os/cli/issues/172)) ([962ffb9](https://github.com/astrale-os/cli/commit/962ffb914f73fcc0a75419d457f61265a8e1f035))

## [1.0.0-beta.18](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.17...cli/v1.0.0-beta.18) (2026-08-26)


### Bug Fixes

* **commands:** use current Schema client contracts ([#170](https://github.com/astrale-os/cli/issues/170)) ([9ca78e9](https://github.com/astrale-os/cli/commit/9ca78e991ed3ad97570604855fe72ba2e48ecdb3))

## [1.0.0-beta.17](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.16...cli/v1.0.0-beta.17) (2026-08-26)


### Bug Fixes

* **commands:** remove stale UI diff guidance ([#168](https://github.com/astrale-os/cli/issues/168)) ([b50fb0c](https://github.com/astrale-os/cli/commit/b50fb0c29defc9b3cccd4c85ea820b02653bfae3))

## [1.0.0-beta.16](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.15...cli/v1.0.0-beta.16) (2026-08-26)


### Bug Fixes

* **ui:** own Domain registry workspaces ([#166](https://github.com/astrale-os/cli/issues/166)) ([0c79838](https://github.com/astrale-os/cli/commit/0c7983856b7e51500fc17744960cea410ba70e6b))

## [1.0.0-beta.15](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.14...cli/v1.0.0-beta.15) (2026-08-26)


### Bug Fixes

* **ui:** preserve family registry file provenance ([#164](https://github.com/astrale-os/cli/issues/164)) ([3796f0a](https://github.com/astrale-os/cli/commit/3796f0a041b0d2b71e483ee236e3a55a85d1712b))

## [1.0.0-beta.14](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.13...cli/v1.0.0-beta.14) (2026-08-26)


### Bug Fixes

* **ui:** resolve the published beta channel ([#162](https://github.com/astrale-os/cli/issues/162)) ([4cbae8c](https://github.com/astrale-os/cli/commit/4cbae8cf45ab553312ef55b5ba7dceb05c94c6ef))

## [1.0.0-beta.13](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.12...cli/v1.0.0-beta.13) (2026-08-26)


### Features

* **ui:** add Astrale UI project tooling ([#160](https://github.com/astrale-os/cli/issues/160)) ([097b854](https://github.com/astrale-os/cli/commit/097b854cf5f9f1611d3f428ba95af173a51a88be))


### Bug Fixes

* **cli:** retain query and binary delivery evidence ([#157](https://github.com/astrale-os/cli/issues/157)) ([7cf55a5](https://github.com/astrale-os/cli/commit/7cf55a5d45d31a8a205b4d46f7517156349725a6))
* **commands:** mint reusable Kernel credentials ([#158](https://github.com/astrale-os/cli/issues/158)) ([634843c](https://github.com/astrale-os/cli/commit/634843c74d548bbace8cde493049fefdd3ddd0cf))


### Performance Improvements

* **admin:** remove routine schema reflection ([#161](https://github.com/astrale-os/cli/issues/161)) ([26c1e56](https://github.com/astrale-os/cli/commit/26c1e56b9bb39934ab8c550e913d4a9a96195842))

## [1.0.0-beta.12](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.11...cli/v1.0.0-beta.12) (2026-08-25)


### Bug Fixes

* **view:** preserve credential and viewer build evidence ([#149](https://github.com/astrale-os/cli/issues/149)) ([c519a44](https://github.com/astrale-os/cli/commit/c519a44382fce37a753f8e070ca75c8e3b712174))

## [1.0.0-beta.11](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.10...cli/v1.0.0-beta.11) (2026-08-25)


### Bug Fixes

* **package:** ship current Shell credential boundary ([#147](https://github.com/astrale-os/cli/issues/147)) ([790957e](https://github.com/astrale-os/cli/commit/790957e5fcaf96c11144fa01a438b441ab6d6c4b))

## [1.0.0-beta.10](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.9...cli/v1.0.0-beta.10) (2026-08-25)


### Bug Fixes

* **auth:** expire domain callback credentials ([#141](https://github.com/astrale-os/cli/issues/141)) ([4d1019f](https://github.com/astrale-os/cli/commit/4d1019fe3d22830fc259169cbd3947bd3d69f2c8))
* **commands:** separate managed and bookmark status ([#140](https://github.com/astrale-os/cli/issues/140)) ([3d487ed](https://github.com/astrale-os/cli/commit/3d487edfe562791a23bef45060112492e60c68cb))
* **package:** consume the qualified public SDK closure ([#143](https://github.com/astrale-os/cli/issues/143)) ([020db41](https://github.com/astrale-os/cli/commit/020db41da0910b5a24470f74997375ea4bb0eef2))

## [1.0.0-beta.9](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.8...cli/v1.0.0-beta.9) (2026-08-24)


### Bug Fixes

* persist exact Instance caller identity ([631f2ea](https://github.com/astrale-os/cli/commit/631f2ea1d9ac244623a74632d86b50f264216d90))
* persist exact Instance caller identity ([98a8eec](https://github.com/astrale-os/cli/commit/98a8eec5affaf94a5c03a0fb9cde22b985d5a8f7))


### Documentation

* preserve Class hierarchy semantics ([09bc29d](https://github.com/astrale-os/cli/commit/09bc29dbbbb4b5ff555c870ee479c17225ad1a58))
* remove retired Host vocabulary ([e703b27](https://github.com/astrale-os/cli/commit/e703b27a1d8f58ae0e23ad546b3afb12fc414f6b))

## [1.0.0-beta.8](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.7...cli/v1.0.0-beta.8) (2026-08-24)


### Bug Fixes

* **cli:** retain explicit debug evidence ([#135](https://github.com/astrale-os/cli/issues/135)) ([c17ea15](https://github.com/astrale-os/cli/commit/c17ea153898000cd1050aa368c4a738544880af4))

## [1.0.0-beta.7](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.6...cli/v1.0.0-beta.7) (2026-08-24)


### Bug Fixes

* **ci:** publish cli through npm ([55c5fd2](https://github.com/astrale-os/cli/commit/55c5fd28eb0606f13ec799108d85668fb8b5a251))
* **ci:** publish CLI through npm ([81c5747](https://github.com/astrale-os/cli/commit/81c57476fbb30343eb096b4b4cba2f23bc5ffe86))

## [1.0.0-beta.6](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.5...cli/v1.0.0-beta.6) (2026-08-24)


### Bug Fixes

* align CLI error dependency cohort ([2de97ba](https://github.com/astrale-os/cli/commit/2de97baf9c7074a28db1cf8f8a383d51160d94da))
* **deps:** qualify published sdk and shell ([0003da2](https://github.com/astrale-os/cli/commit/0003da26211cf1a0eee81c08ce2dfb7eca44e98e))
* **deps:** require compatible shell release ([7282c20](https://github.com/astrale-os/cli/commit/7282c20bcc92b213147f3abab31ddb2afb05a21c))
* **deps:** require sdk facade release ([4c777f7](https://github.com/astrale-os/cli/commit/4c777f7d6fd44baf1ac1969cbb688bff274a8216))
* normalize CLI failure presentation ([96b16be](https://github.com/astrale-os/cli/commit/96b16be142c946dfdaff9d8f54bbbf9180f0d2c2))
* normalize CLI failure presentation ([d81fad9](https://github.com/astrale-os/cli/commit/d81fad95095bfd0391d5ebc0de49102fa043b265))
* **studio:** consume kernel through sdk ([b1a907a](https://github.com/astrale-os/cli/commit/b1a907ab1bae952ee353d61d0af37c41f5d9c453))
* **studio:** restore SDK V1 browser fixture ([cd172b0](https://github.com/astrale-os/cli/commit/cd172b09162b7b00e1e4b93670f1cd9637f766fa))


### Documentation

* record cli cohort credential blocker ([73efde7](https://github.com/astrale-os/cli/commit/73efde7340ea115e9f3a91d4a9a1df357e4c9277))
* record fresh CLI kernel proof ([cf24cd2](https://github.com/astrale-os/cli/commit/cf24cd22fafefb60f93304aedd40245e445e1354))
* replace stale Domain skill with SDK V1 ([30facea](https://github.com/astrale-os/cli/commit/30facea4b31b7caf18b663e9384bcb6978bf0030))
* replace stale Domain skill with SDK V1 ([465f8e9](https://github.com/astrale-os/cli/commit/465f8e98f8fe7010906c9aa9c819df387ae2464e))

## [1.0.0-beta.5](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.4...cli/v1.0.0-beta.5) (2026-08-21)


### Bug Fixes

* adopt the official Kernel cohort ([#127](https://github.com/astrale-os/cli/issues/127)) ([153bd19](https://github.com/astrale-os/cli/commit/153bd19e9d01bf382441c1a64ec6a405ac7fb582))
* bind admin domains through current session APIs ([5058d8c](https://github.com/astrale-os/cli/commit/5058d8c79becd0ee93bc93cad7cc35418982a051))
* bind updates to executable ownership ([3c97711](https://github.com/astrale-os/cli/commit/3c97711ecd8076c01b34bcf820cf2588d30102b0))
* **host:** sandbox all mounted views [skip ci] ([24a2dd7](https://github.com/astrale-os/cli/commit/24a2dd7ae41a35e025492e5e7d83e05f0536da20))
* **lib:** bind updates to executable ownership ([e5a44e2](https://github.com/astrale-os/cli/commit/e5a44e2dfc4e4db1c6fc60a426667acffb3338ae))
* migrate legacy WorkOS client ID ([50ee228](https://github.com/astrale-os/cli/commit/50ee228004d284fc84e6f7ab8206e962f6d01cd4))
* migrate legacy WorkOS client ID ([6344a76](https://github.com/astrale-os/cli/commit/6344a765333ac589cc692f545e88253155dddb86))

## [1.0.0-beta.4](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.3...cli/v1.0.0-beta.4) (2026-08-21)


### Bug Fixes

* select Admin target from release channel ([aba0771](https://github.com/astrale-os/cli/commit/aba077115c6c86080c0760d2c086d39a0644a517))
* set default WorkOS client ID ([1e016af](https://github.com/astrale-os/cli/commit/1e016af7bc17121594207fce63b8a4002c428942))
* set default WorkOS client ID ([c91a51a](https://github.com/astrale-os/cli/commit/c91a51aba93bb41bffe82a6fc523066d9b2b3cb4))


### Documentation

* document astrale-dev for testing local CLI source live ([d123c73](https://github.com/astrale-os/cli/commit/d123c73df452c2c9a49b6e7061c409b07aff1c54))

## [1.0.0-beta.3](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.2...cli/v1.0.0-beta.3) (2026-08-21)


### Bug Fixes

* **deps:** adopt public SDK beta.9 cohort ([82ca54f](https://github.com/astrale-os/cli/commit/82ca54f7926d62911b81abb3c78fbdbcad7003cc))
* **deps:** adopt public SDK beta.9 cohort ([cc4a7af](https://github.com/astrale-os/cli/commit/cc4a7afca76ac328214bb14194d271fe5f86af3e))

## [1.0.0-beta.2](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.1...cli/v1.0.0-beta.2) (2026-08-21)


### Features

* modernize Studio kernel integration ([57c29b0](https://github.com/astrale-os/cli/commit/57c29b0f9f27c4203dfd5569254496384292e9a7))
* modernize Studio kernel integration ([68f8b16](https://github.com/astrale-os/cli/commit/68f8b1670524512fcd71fb00d9768b794d69a335))


### Bug Fixes

* bind admin calls through current session ([a0b3f49](https://github.com/astrale-os/cli/commit/a0b3f4978ec8194232b79079610ac6f71012c9d2))
* bind Admin calls through current sessions ([ec772e8](https://github.com/astrale-os/cli/commit/ec772e8f433e341471336529d1a720e71d6cc98b))
* **lib:** persist OAuth client per IdP session ([39f2f93](https://github.com/astrale-os/cli/commit/39f2f93606c0b3c598a9f7e15e343c4704fccaf0))
* **lib:** persist OAuth client per IdP session ([d9c20fe](https://github.com/astrale-os/cli/commit/d9c20fe8c2ecd0aa55f5056a1857b431c5f40f29))
* migrate CLI to current beta cohort ([eb3b999](https://github.com/astrale-os/cli/commit/eb3b9998673713f92d21beee00acafa4c8f80f82))
* restore public SDK dependency cohort ([951b2e6](https://github.com/astrale-os/cli/commit/951b2e6f61679feb7c15487976f76d46bdbc173d))
* restore public SDK dependency cohort ([9b3e9b5](https://github.com/astrale-os/cli/commit/9b3e9b5b9f0d70084014a4bfe96fc7a3f9b9479c))
* support environment-scoped instance routes ([2925693](https://github.com/astrale-os/cli/commit/2925693d744b3cdc7e5a2bdc834b5598202a8e31))
* support environment-scoped instance routes ([b32b82a](https://github.com/astrale-os/cli/commit/b32b82ae0b74bb82988c2866474b9b41d5d821d4))
* support published client binding API ([49ef52f](https://github.com/astrale-os/cli/commit/49ef52ff586c3e9764f8fd4435561f9d4259b101))
* use canonical Domain Publication ([4fb1814](https://github.com/astrale-os/cli/commit/4fb1814c7bbf56a724ef3f3a94142241ed587f85))
* use canonical Domain Publication ([f2ecbce](https://github.com/astrale-os/cli/commit/f2ecbce70ea4666c90c0493f2d28e5de7e8d9bcb))

## [1.0.0-beta.1](https://github.com/astrale-os/cli/compare/cli/v1.0.0-beta.0...cli/v1.0.0-beta.1) (2026-08-20)


### Bug Fixes

* **admin:** delegate default Host placement ([b0b8033](https://github.com/astrale-os/cli/commit/b0b8033ee0159aa9df8f5a5a7db8a5a5291ad1cf))
* **cli:** respect update release channel ([b19e6d2](https://github.com/astrale-os/cli/commit/b19e6d2902d7f0719ad75ccbd47ce970beac2b1f))

## [1.0.0-beta.0](https://github.com/astrale-os/cli/compare/cli/v0.8.1-alpha.7...cli/v1.0.0-beta.0) (2026-08-20)


### ⚠ BREAKING CHANGES

* **commands:** call --describe is gone (use introspect). token --json is an object. Empty identity state has no default identity.
* **commands:** `astrale describe` is no longer a command. Use `astrale get <target>`.
* **commands:** `astrale ls` is no longer a command. Use `astrale query <source> --edge <class>`.
* adopt path-only invocation
* **commands:** split reads — get = point read, query = structured AST read over function.get
* **commands:** fold get children flags into a single --children <json>
* **commands:** retarget domain install to kernel Domain.install
* `astrale logs <service>` (positional) is now `astrale logs --service <name>`; the default reads the kernel journal.

* **commands:** fold get children flags into a single --children &lt;json&gt; ([57bc66c](https://github.com/astrale-os/cli/commit/57bc66c9a094412cc3614f82b194700c1ced66cd))
* **commands:** retarget domain install to kernel Domain.install ([edc77bd](https://github.com/astrale-os/cli/commit/edc77bd5b673d374a6eec0f79745734aa4789573))


### Features

* add --timing flag to astrale logs (per-step breakdown) ([e41dabf](https://github.com/astrale-os/cli/commit/e41dabf7de22127ae2e15a41a3a74bb213ec6c98))
* add Domain Studio (`astrale studio`) shipped inside the CLI ([3674d6b](https://github.com/astrale-os/cli/commit/3674d6b69c825eb6222070df4d2e95f9cf249ff6))
* add guided `astrale setup` onboarding command ([f53f192](https://github.com/astrale-os/cli/commit/f53f192f73fb2702a5f3563b4a25c8267b7c5943))
* add schema module tests and client package extraction ([5a9831f](https://github.com/astrale-os/cli/commit/5a9831f02e121a57b9bdd076a7657e47eaf8d07b))
* adopt kernel client session vocabulary ([5e5ecdf](https://github.com/astrale-os/cli/commit/5e5ecdffb075b4f95125130da011d27e090106dd))
* adopt Kernel Client Session vocabulary ([cc41f23](https://github.com/astrale-os/cli/commit/cc41f23a6dcf7a6dfea6fe56302d0a22a73a3c5a))
* adopt path-only invocation ([ea5924c](https://github.com/astrale-os/cli/commit/ea5924c0b7cffe69851f3da9be248b9b6894d1f9))
* astrale logs --timing (per-step dispatch breakdown) ([f8aa125](https://github.com/astrale-os/cli/commit/f8aa125bd0527c7b16f069f7d6d98a535312a66b))
* astrale logs &lt;service&gt; — tail a managed service's runtime buffer ([31eb22d](https://github.com/astrale-os/cli/commit/31eb22da767350fe1f2e0aaa2d3e01b0ac82dc13))
* astrale logs reads the kernel journal (Root.journal) by default ([8b61899](https://github.com/astrale-os/cli/commit/8b61899fa9c4f48a1ff34ccc19c3d1dbe9d03254))
* astrale logs reads the kernel journal (Root.journal) by default ([50e0c58](https://github.com/astrale-os/cli/commit/50e0c587c83111d0388906dbb2bb446f7a633708))
* astrale view — single-view sessions in an emulated shell host ([4df3125](https://github.com/astrale-os/cli/commit/4df3125de3e3d8a2a75d28510b197428ff8406cc))
* astrale view — single-view sessions in an emulated shell host ([9f2d855](https://github.com/astrale-os/cli/commit/9f2d8554004254d21c0ab6756a8057a7817e85c3))
* **auth:** exchange domain credentials ([1a4e881](https://github.com/astrale-os/cli/commit/1a4e88147b3efeb0739c53c023d0c6ebbeed2f21))
* **cli:** checkpoint domain token integration ([baaf09c](https://github.com/astrale-os/cli/commit/baaf09c4f79b0381f641e67a53d53b3f58a4d159))
* **cli:** checkpoint Domain token integration ([6f098ed](https://github.com/astrale-os/cli/commit/6f098ed8bf624f55550804848014722320fdf88a))
* **cli:** connect-core seam + IdP device-flow onVerification ([#34](https://github.com/astrale-os/cli/issues/34)) ([1e495e4](https://github.com/astrale-os/cli/commit/1e495e40b1034c614f230fd624496abc91bfdba0))
* **cli:** distinguish Kernel and Domain issuers ([8067412](https://github.com/astrale-os/cli/commit/8067412fe2f74ff620a652c6db4d54e2e99ccf31))
* **commands:** add `astrale browser` to drive the GUI via agent-browser ([44bed0b](https://github.com/astrale-os/cli/commit/44bed0b6d821958db47c9ae478f2910dd4ff318f))
* **commands:** add domain list and complete the domain DX refactor ([7b1b240](https://github.com/astrale-os/cli/commit/7b1b2404975249f42ce10e74e18b5c2aa966c208))
* **commands:** add schema operation recovery ([103fcb5](https://github.com/astrale-os/cli/commit/103fcb514c94484c7afa8c366c4cd89c7b5a6c3c))
* **commands:** add schema operation recovery ([e47eb3b](https://github.com/astrale-os/cli/commit/e47eb3b9728ba839649c8eb8f141fd1fa06b4e80))
* **commands:** adopt owned managed instances ([8fbbfd8](https://github.com/astrale-os/cli/commit/8fbbfd8d9beb5af82b915a88d4aa53be9c4bf4a7))
* **commands:** adopt owned managed instances ([a674fbf](https://github.com/astrale-os/cli/commit/a674fbf40fb06a6fba55e5e3a83aabe9395e0261))
* **commands:** candidate-based instance use resolution + list twin-merge + review fixes ([7a9df07](https://github.com/astrale-os/cli/commit/7a9df07ad9fe46613d47cbae6347975e19e2cb94))
* **commands:** drop the admin control-plane confirm prompt in setup ([1ae9c3f](https://github.com/astrale-os/cli/commit/1ae9c3f6cdad377c90683985b020557d1dcd3fc4))
* **commands:** exchange Domain credentials ([e267af7](https://github.com/astrale-os/cli/commit/e267af724fda4d8c8aa6af313a0e72314d730c2d))
* **commands:** gate identity overrides at install behind a DANGER consent prompt ([784f35d](https://github.com/astrale-os/cli/commit/784f35dd5363356f5c6f4224576555dca26c9ca2))
* **commands:** refresh installed agent skills on astrale update ([af69416](https://github.com/astrale-os/cli/commit/af694163c8b95ac856316906843e9a3f850bea1c))
* **commands:** remove astrale describe in favor of get ([077da30](https://github.com/astrale-os/cli/commit/077da30047052563bc62d9cb77f9ec8d068200a9))
* **commands:** remove astrale ls in favor of query ([fa6dd54](https://github.com/astrale-os/cli/commit/fa6dd54db9f25d7f65c9844c68872e0f820b27ee))
* **commands:** ship CLI surface R1–R17 (introspect, honest errors) ([21c02cf](https://github.com/astrale-os/cli/commit/21c02cf49f4be5993b5031580502d09e8107f498))
* **commands:** split reads — get = point read, query = structured AST read over function.get ([fa1403b](https://github.com/astrale-os/cli/commit/fa1403b81cedca55b041be5a874e6245e755ac72))
* complete kernel v2 cli migration ([f381c54](https://github.com/astrale-os/cli/commit/f381c54b1924179b30edc12949442f5f7e509f95))
* cut get/ls/describe over to function.get; add astrale mutate ([147ea17](https://github.com/astrale-os/cli/commit/147ea173c0a24a6c7ac6e9e4f18308f75a937c96))
* cut get/ls/describe over to function.get; add mutate command ([f502e15](https://github.com/astrale-os/cli/commit/f502e15050f2b700055ca6f6284777d27de288b2))
* enhance instance status reporting and readiness checks ([4f671ee](https://github.com/astrale-os/cli/commit/4f671eea4d90cae29d515d6ef771d2bf0c949fba))
* **host:** add kernel v2 connection seam ([1d47aaf](https://github.com/astrale-os/cli/commit/1d47aafc6bdb62d9d0ed342e7f141030c2e9e8d7))
* idempotent 'domain publish' + astrale-domain skill metadata ([fb28d86](https://github.com/astrale-os/cli/commit/fb28d86f0eee2a7af8f4a3af9d6446a3fe89f1c8))
* include error data (cause chain) in --debug extras ([b0aa454](https://github.com/astrale-os/cli/commit/b0aa454a770da768f0e7d606f0ebf7581bc04b86))
* lazy whoami-backed [@self](https://github.com/self) for idp identities ([01c45d0](https://github.com/astrale-os/cli/commit/01c45d0c02861ef32117fb7b6ef7bb33b0964fa4))
* **lib:** publish astrale-domain skill from the cli repo ([c08dc7c](https://github.com/astrale-os/cli/commit/c08dc7cafd8b73d6bf00ad37de15718faeb86cea))
* local telemetry — session recorder, harness adapters, opportunistic DX analyzer ([46dbe55](https://github.com/astrale-os/cli/commit/46dbe55f391187792c71c3eb3871cd1fbd3895c0))
* local telemetry — session recorder, harness adapters, opportunistic DX analyzer ([34fe32c](https://github.com/astrale-os/cli/commit/34fe32c35caf2586e00b42c37a287400e709cae5))
* make 'domain publish' idempotent — skip no-op catalog writes ([5b9866d](https://github.com/astrale-os/cli/commit/5b9866de8baa08cf00bd7ce67727d2dc19c773e1))
* make Studio domain headers draggable ([0a6f502](https://github.com/astrale-os/cli/commit/0a6f502006b2774ededa4f6704f4452d66b2f131))
* migrate cli commands to kernel v2 ([8e23663](https://github.com/astrale-os/cli/commit/8e236636d4b7cc16154e9215376e118c5822443c))
* migrate CLI commands to Kernel V2 ([af15fee](https://github.com/astrale-os/cli/commit/af15fee76b681daa0f525a98cde3cb0c89732cf3))
* publish astrale-cli skill for npx skills / gh skill / Claude plugin ([aeb43b8](https://github.com/astrale-os/cli/commit/aeb43b83ac37731ac2e8e95ff7f9c969ea0329f7))
* publish CLI + Domain Studio to npm as @astrale-os/cli ([da5d79e](https://github.com/astrale-os/cli/commit/da5d79e3fe58ba3000326e5ddcd797c8dd30fd14))
* refine domain dx refactor ([f92c168](https://github.com/astrale-os/cli/commit/f92c1683c30e34d213c3abb1f39f76b1df738760))
* secure CLI identity transfer ([69ff96f](https://github.com/astrale-os/cli/commit/69ff96f0c512362be0ba00dd10800fa1673c3ddd))
* show op latency column in astrale logs ([2548353](https://github.com/astrale-os/cli/commit/2548353b39de5c77851ae7d51be4c9450e6eede6))
* show op latency in astrale logs ([b60a77c](https://github.com/astrale-os/cli/commit/b60a77c62bef77eacdfac8790271a473c05741ae))
* **skills:** publish astrale services guidance ([#76](https://github.com/astrale-os/cli/issues/76)) ([18cca62](https://github.com/astrale-os/cli/commit/18cca62b861cb99083b88874ccd0abf6f38b9dcd))
* studio exports ASTRALE_SESSION; skill end-of-task DX-issue checklist ([8f94fb1](https://github.com/astrale-os/cli/commit/8f94fb1132d9af45446284a1af2433f4d33c0ef9))
* studio exports ASTRALE_SESSION; skill end-of-task DX-issue checklist ([717a612](https://github.com/astrale-os/cli/commit/717a61297d6481e6131aecca71ea4f32c05a853e))
* studio UX fixes and comment/anchor improvements ([a01d670](https://github.com/astrale-os/cli/commit/a01d670ff221081641e79ff50c08c50c24cefd31))
* studio UX fixes and comment/anchor improvements ([fcb8d5f](https://github.com/astrale-os/cli/commit/fcb8d5fe336d05c5936c5e0fdde5072d679ac628))
* studio visibility + interface materialization, gateway & CLI WIP ([a9230d7](https://github.com/astrale-os/cli/commit/a9230d73a2ebbd22f25d8042c849a87fc26d6e83))
* **studio:** add Codex harness and model selection ([027701c](https://github.com/astrale-os/cli/commit/027701c0e274ce503805bc27f8799330fc3f0bfa))
* **studio:** add Codex harness and model selection ([119c2b5](https://github.com/astrale-os/cli/commit/119c2b5e19b0302638a94c38e6cce7d1c2d9f359))
* **studio:** add multi-domain workspaces ([170f0d7](https://github.com/astrale-os/cli/commit/170f0d744bb7454c9d3521f6f833c381640c76e1))
* **studio:** compose multiple domains on canvas ([5bcfb14](https://github.com/astrale-os/cli/commit/5bcfb1407402722e790c8bbaa9fbde3aec9b317f))
* **studio:** guard and resize workspace domains ([84d5801](https://github.com/astrale-os/cli/commit/84d580161b089d090f349abc0bd0bf4f27ca980f))
* support current kernel schema in Studio ([a8fc0d1](https://github.com/astrale-os/cli/commit/a8fc0d1984aaff961813c2d78270b8062589ec14))
* unified per-element studio canvas visibility layer ([7fb9193](https://github.com/astrale-os/cli/commit/7fb919383210923f6ad7f7cb6d29105f0b96f8d7))
* unify Studio domain canvas controls ([6144626](https://github.com/astrale-os/cli/commit/6144626cc95efa4f2a1def4ae8ff012607a6ab29))
* version CLI identity state ([56b8b2e](https://github.com/astrale-os/cli/commit/56b8b2e3dd986299d505c02fdd7a65043821360d))
* **view:** route open intents to associated views ([9f8c2b1](https://github.com/astrale-os/cli/commit/9f8c2b156097eb805a31c15ff2143bfdd5096902))
* warn when the admin bookmark pins a different identity on create ([3784c76](https://github.com/astrale-os/cli/commit/3784c76efecf16206b6ab112570869383d11e04a))


### Bug Fixes

* [@self](https://github.com/self) for idp identities — refuse with the whoami recipe instead of expanding the idp subject ([0c83325](https://github.com/astrale-os/cli/commit/0c83325db4f3bd67eca209bd9b02ec9366f5899f))
* analyzer files issues with --ci and plain-ASCII bodies (non-ci hang) ([9534203](https://github.com/astrale-os/cli/commit/9534203e14e936304dadbaed46cd8251fa564972))
* **ci:** allow ignored staged files ([63eb1a2](https://github.com/astrale-os/cli/commit/63eb1a29cc2906a10063d2c3a57c43773b258a49))
* **ci:** automate CLI beta releases ([0aca523](https://github.com/astrale-os/cli/commit/0aca523b9d7646255a2ce5cce6c7c3c76c154617))
* **ci:** automate CLI beta releases ([e633eeb](https://github.com/astrale-os/cli/commit/e633eeb98c96c66e8257ee4620e2347a5f3b34d9))
* **ci:** resolve [@astrale-os](https://github.com/astrale-os) from public npm + refresh lockfile ([d90fee4](https://github.com/astrale-os/cli/commit/d90fee4dde8ce3f757fe0c7ca547af0644795062))
* **ci:** resolve unpublished Shell for Studio bun install ([223b133](https://github.com/astrale-os/cli/commit/223b133b725e642dffaf2cfe1e21f0e529313000))
* **ci:** resolve unpublished Shell for Studio bun install ([eff5503](https://github.com/astrale-os/cli/commit/eff55037a4d39df9612ea25a07be44e98ce1eca3))
* **ci:** restore automated CLI publishing ([ab5d246](https://github.com/astrale-os/cli/commit/ab5d2469bd08bc242335db0caf703f46d04b3381))
* **cli:** align with current kernel APIs ([b03911f](https://github.com/astrale-os/cli/commit/b03911f41ac6dca361e63093433883ef30a918f0))
* **cli:** align with current kernel APIs ([585d961](https://github.com/astrale-os/cli/commit/585d961cf9b41e781d03a890bf36ff1334ee2a53))
* **cli:** bind Admin calls to installed Domain ([f5e95d3](https://github.com/astrale-os/cli/commit/f5e95d3497b673ad195df03d16c9b3e78cfafd70))
* **cli:** bind Admin calls to installed Domain ([9336c44](https://github.com/astrale-os/cli/commit/9336c44ef58536cb23cc6d10056139881d1d1ed2))
* **cli:** compose private and public TLS trust ([0cff538](https://github.com/astrale-os/cli/commit/0cff5387a033421b248b6915a27e75a728456779))
* **cli:** harden Domain transport and auth diagnostics ([faa35dc](https://github.com/astrale-os/cli/commit/faa35dcc3571c8f094156189b736d64c487876c0))
* **cli:** keep command timeout defaults ([6554e95](https://github.com/astrale-os/cli/commit/6554e9509e74a6a3ecbf13901f94dd81caed4b8f))
* **cli:** preserve same-audience session expiry ([960dcd8](https://github.com/astrale-os/cli/commit/960dcd8aa66dcf1c4d771d1c5c6cceafe1aaaea8))
* **cli:** read the declared origin from /meta.origin ([#95](https://github.com/astrale-os/cli/issues/95)) [skip ci] ([9103210](https://github.com/astrale-os/cli/commit/91032108fe66147c02b7dab5050ed12e24920c3d))
* **cli:** validate token exchange responses ([ceb981b](https://github.com/astrale-os/cli/commit/ceb981b4786b353def19cb202cb5af5bdcfc7609))
* **commands:** align logs, describe, install, and mutate with Kernel V2 ([5ec14f0](https://github.com/astrale-os/cli/commit/5ec14f0701dcd80e392b0b1bb3e16d4ed4c44885))
* **commands:** align logs, describe, install, and mutate with Kernel V2 ([b4598fe](https://github.com/astrale-os/cli/commit/b4598fe9b96a1b68260ee9972182eeda5140e4df))
* **commands:** clarify domain and bookmark trust failures [skip ci] ([c4a49f7](https://github.com/astrale-os/cli/commit/c4a49f7b43d9c9f00637cafe0e05e54e07573b15))
* **commands:** clarify domain and bookmark trust failures [skip ci] ([5127f81](https://github.com/astrale-os/cli/commit/5127f81af45a493254ef7337db0c06b340db4acd))
* **commands:** clarify installed CLI runtimes ([d0b1f70](https://github.com/astrale-os/cli/commit/d0b1f70cf353300f0a6469888de1cd3bd6bf3128))
* **commands:** clarify published cli runtime (issue iss_90fd577f) ([ae1ea16](https://github.com/astrale-os/cli/commit/ae1ea16553da99b1a881db5ffc3e96fef0642b15))
* **commands:** correct call payload guidance ([1fc9e73](https://github.com/astrale-os/cli/commit/1fc9e738b9089265e463d6ee855b7ee2d309e333))
* **commands:** document call payload inputs (issue iss_60382d35) ([2614053](https://github.com/astrale-os/cli/commit/26140535bebb8f4cafc126a890c1740f720cdff4))
* **commands:** identity register resolves classes via graph.query; skills teach doors-only reads ([80e8a40](https://github.com/astrale-os/cli/commit/80e8a408439889d1c38e76b44f78fb09cf56d584))
* **commands:** list view candidates before selection ([11be6ba](https://github.com/astrale-os/cli/commit/11be6ba6b0c4d0b0d393b170791a19bd28f9b222))
* **commands:** narrow view port lock boundary ([4414821](https://github.com/astrale-os/cli/commit/441482167697b535029be4a8ae25810ae2c21c51))
* **commands:** refresh graph document examples ([51c4855](https://github.com/astrale-os/cli/commit/51c4855f84c1d4be36c4759ebd3143df5da070d8))
* **commands:** render missing-argument errors + spinner on admin instance commands ([9c4e03c](https://github.com/astrale-os/cli/commit/9c4e03c97d84a9665258e6a33d2695f92cfc6015))
* **commands:** serialize view port allocation (issue iss_414b7690) ([aa794c0](https://github.com/astrale-os/cli/commit/aa794c0b034512f9a6a08042b6ced70e80776052))
* **commands:** serialize view session port allocation ([90538fb](https://github.com/astrale-os/cli/commit/90538fbcebcad6e81eed8f8771970f72a249d1f8))
* **commands:** surface actionable kernel errors ([452097f](https://github.com/astrale-os/cli/commit/452097fe483fbad9849850bcc6485f8996dd6614))
* **commands:** surface actionable kernel errors ([3f89567](https://github.com/astrale-os/cli/commit/3f8956764f87633a269b9261ac2e5d153c0ef5bf))
* **commands:** use point read for get ([5f0b3fd](https://github.com/astrale-os/cli/commit/5f0b3fdaa2f706807d11b152efe164a95aab81f2))
* **commands:** use semantic admin method paths ([9b5d1b2](https://github.com/astrale-os/cli/commit/9b5d1b2e4e2ab592ee7c046ed9f3293c5b2ec031))
* **commands:** use semantic admin method paths ([a271fbf](https://github.com/astrale-os/cli/commit/a271fbf42e4882fef198fd32fd6bbc6eb63e3484))
* **commands:** use vendored schema syscall ([7a9f404](https://github.com/astrale-os/cli/commit/7a9f404ff3fecc69fbf06dc182ed45b787c31613))
* **connection:** align admitted host hops ([49c3b91](https://github.com/astrale-os/cli/commit/49c3b91f7b3bcef5ef24a91e87de6c0bb3dc6995))
* create runs as the logged-in identity; stale bookmark orgs self-heal ([7d7a792](https://github.com/astrale-os/cli/commit/7d7a7923e9f6b8235dff48adeb024bd1dde2196d))
* **deps:** consume Kernel V2 edge DSL without private tmp packs ([7a833d6](https://github.com/astrale-os/cli/commit/7a833d66f9bc7221a4043c075cc3c04eea9bdac2))
* **deps:** consume Kernel V2 edge DSL without private tmp packs ([435bb00](https://github.com/astrale-os/cli/commit/435bb002cbbe3d9f6084275454f95236bd9462c1))
* **deps:** declare msgpackr for package builds ([034ca16](https://github.com/astrale-os/cli/commit/034ca1694faf6ef01af7c9d1f03aaea094a68fd9))
* **deps:** declare package build dependencies ([de35cb5](https://github.com/astrale-os/cli/commit/de35cb53403ba1cfef724a62d2671278e837e77b))
* **deps:** floor kernel-client at 0.3.1 (single kernel-core) ([94c92a4](https://github.com/astrale-os/cli/commit/94c92a419ead9b1dcd7265d066a9a85ec74b7c33))
* **deps:** floor kernel-client at 0.3.1 (single kernel-core) ([138e61b](https://github.com/astrale-os/cli/commit/138e61bb8b62e174a2ea60662a96d0b0db4088b3))
* **deps:** resolve high-severity Dependabot advisories ([f45aa47](https://github.com/astrale-os/cli/commit/f45aa4777653ebeccfca82819e4c72565050303d))
* **domain:** clarify uninstall data safety ([26bcf68](https://github.com/astrale-os/cli/commit/26bcf68fb38c5b007b053dd7679a137b47189668))
* **domain:** preserve Admin install upgrade errors ([6d36d1c](https://github.com/astrale-os/cli/commit/6d36d1ccfe94d7421c45d4993d0c16f3dc74fbc9))
* enhance error handling in instance deletion command ([2af3650](https://github.com/astrale-os/cli/commit/2af3650a998bbc084ace8bf4d813a876908e758b))
* **errors:** explain non-public domain addresses [skip ci] ([578b878](https://github.com/astrale-os/cli/commit/578b878be0129482baa392ab205fde84ef0a172b))
* **errors:** render structured function input issues ([312539c](https://github.com/astrale-os/cli/commit/312539ce2e323b635dee609e5074942fa4780445))
* guide alpha create users to auth login ([a0915b3](https://github.com/astrale-os/cli/commit/a0915b3a23df21ecda17711544a72d12edbc0df8))
* harden cli release updates ([9b1c740](https://github.com/astrale-os/cli/commit/9b1c740f630c3b9eaa63d2002372b54b13da4669))
* **host:** refresh local view runtime [skip ci] ([f13f78b](https://github.com/astrale-os/cli/commit/f13f78bc4701f07ebc15a0a15542ae616ba74eea))
* include default WorkOS alpha client id ([ace009c](https://github.com/astrale-os/cli/commit/ace009ce307e0287d88f06d47e28afe4f42173bd))
* instance store read no longer rewrites the file — active clobber race ([540052a](https://github.com/astrale-os/cli/commit/540052a7cd82d283ae4f8876ccbba3335767eabe))
* keep managed instances out of bookmarks ([dbe80af](https://github.com/astrale-os/cli/commit/dbe80af009270980a59effd860917c15be5873d4))
* kernel-client/kernel-core are runtime deps (CLI source imports them) ([1b25d42](https://github.com/astrale-os/cli/commit/1b25d422cd2377122a76c189f79f1cf1b8a2dcd7))
* **lib:** bind exchange cache to user proof ([4e6fc78](https://github.com/astrale-os/cli/commit/4e6fc784db250427aa64f2bb2d2affd94dd3d6d4))
* **lib:** drop unused Admin Host property helpers ([aa3713b](https://github.com/astrale-os/cli/commit/aa3713b8e339d01f1d0d32ed735c440594ab87ed))
* **lib:** durable IdP sessions — locked refresh, per-audience tokens, transient error split ([88839a1](https://github.com/astrale-os/cli/commit/88839a1fa3e49d8aff345e74583847993b99f0b8))
* **lib:** keep open-intent tests runtime-independent ([1396af4](https://github.com/astrale-os/cli/commit/1396af44a6982d71e68395c3962d18b9c7734b21))
* **lib:** refresh idp self registrations ([bd19ca8](https://github.com/astrale-os/cli/commit/bd19ca8251ca1c8cbafdee6545b7e2c193d43ab3))
* normalize managed instance bookmarks ([cc36377](https://github.com/astrale-os/cli/commit/cc363773fc859249f371bff610704ca615ed3a5f))
* pin token scoping to the org returned by instance create ([db519e4](https://github.com/astrale-os/cli/commit/db519e4bbf2b597c02c7f2dcafc8ee5accc0c467))
* regenerate cli lockfile for studio deps; studio create-&gt;context nav ([a5b0646](https://github.com/astrale-os/cli/commit/a5b06462ef44221424bc39d3c06a565924410673))
* **release:** bump release-please manifest to 0.4.0-alpha.13 ([fd0c1c3](https://github.com/astrale-os/cli/commit/fd0c1c397a77d98d1ed45a2046bd7a4e25482bd2))
* **release:** restore automated CLI publishing ([91d0c3e](https://github.com/astrale-os/cli/commit/91d0c3e7b1f658bb5c8f5039d574e589df10723c))
* restore Claude model and Ultra controls ([4846f62](https://github.com/astrale-os/cli/commit/4846f620ad14dbca30f9dafcdfad192366b2046d))
* saga-sized default timeout on instance create/delete ([dae38a0](https://github.com/astrale-os/cli/commit/dae38a03c3378e628572ff1109db7445e7cd6db1))
* studio introspection resolves member names from the defineSchema map ([dc54081](https://github.com/astrale-os/cli/commit/dc54081b9e44940a37403a2ce56efe7b04b4cbb2))
* **studio:** discover local preview packages ([7805fa3](https://github.com/astrale-os/cli/commit/7805fa373f1a296d3a036671579a66cdb02b23aa))
* **studio:** stabilize external workspace frames ([f3e23a0](https://github.com/astrale-os/cli/commit/f3e23a049984ae9ea1645c5878fa0f8f3bfb292c))
* support Claude Ultracode mode ([4995187](https://github.com/astrale-os/cli/commit/4995187224f10b77a70d1138cc018604f4c8080c))
* sync standalone lockfile with @astrale-os/shell devDependency ([7b1b3c9](https://github.com/astrale-os/cli/commit/7b1b3c940c34dbcc82f54f806f7a0596fcad36e0))
* sync standalone lockfile with @astrale-os/shell devDependency ([e74f933](https://github.com/astrale-os/cli/commit/e74f9339839d27f3b97679b02a4ca8b3c0dc94a1))
* target native issues domain ([09b5e98](https://github.com/astrale-os/cli/commit/09b5e983fe828380c4c8396434ce44b7c1bfdacc))
* target native issues domain ([cd24aaa](https://github.com/astrale-os/cli/commit/cd24aaa7a0846a80934700b94c6d900d50279fcc))
* telemetry paths resolve at call time; test cleanups confined to tmpdir ([d38aecf](https://github.com/astrale-os/cli/commit/d38aecf59707abe88ddc9c87836706b8485d5c92))
* telemetry review pass — bunfs self-spawn, analyzer sandbox, GC, redaction shapes ([5ec0785](https://github.com/astrale-os/cli/commit/5ec07859f99cce9b97fb9d27093647df97b092c0))
* track cli channel release identity ([5cdf3d5](https://github.com/astrale-os/cli/commit/5cdf3d5a02708fbd1c445d856140df2ca3d2ff02))
* typed fail-fast for unknown -i instances; machine-readable errors in machine mode ([c262b99](https://github.com/astrale-os/cli/commit/c262b99a6acde0f4f9a403734b484ef09f8d475c))
* typed fail-fast for unknown -i instances; machine-readable errors in machine mode ([49f2476](https://github.com/astrale-os/cli/commit/49f2476679b100e16d039717d50aeeb43af23efc))
* unify instance target resolution ([1b1d936](https://github.com/astrale-os/cli/commit/1b1d9362657ffa41c08122750028f4e5e6d5b476))
* update default issuer to 'https://unregistered.invalid' across configurations and tests ([a5d18fc](https://github.com/astrale-os/cli/commit/a5d18fcedd5361da156921253dc3612b77a1e9e2))
* **viewer:** use current shell host configuration ([963bc55](https://github.com/astrale-os/cli/commit/963bc55c309dfeb7fb56aeca9d8b1ce0fc7137ae))
* **viewer:** use current shell host configuration ([9191675](https://github.com/astrale-os/cli/commit/919167579c4eb6d299f114d2b7ff0ecae9049349))
* **view:** list candidates before selection ([9141b18](https://github.com/astrale-os/cli/commit/9141b1809478ed5111dc70d0ee5f9c313f5f0136))
* **view:** resolve packaged viewer from module ([bbf647b](https://github.com/astrale-os/cli/commit/bbf647b34223970e11d5855ec7a9031444b2c160))
* **view:** resolve packaged viewer from module ([d4264f7](https://github.com/astrale-os/cli/commit/d4264f7dd61190d031d8f174952c1334ba32bf1b))
* **view:** wait for settled captures ([845881d](https://github.com/astrale-os/cli/commit/845881d3afd3be635f4fdb16bdbd29296af4a379))
* **view:** wait for settled one-shot captures ([4677b62](https://github.com/astrale-os/cli/commit/4677b62c72465e7824361b3804967383009e620f))


### Performance Improvements

* defer schema layout bundle ([f9ff7dc](https://github.com/astrale-os/cli/commit/f9ff7dc70a98e366ec06bbfd5b0e98b23e2e5927))
* defer schema layout bundle ([2707642](https://github.com/astrale-os/cli/commit/2707642cb15a0a1713f30d993c8c48cec082ac65))


### Documentation

* add frontend architecture guidance to astrale-domain skill ([5b5f311](https://github.com/astrale-os/cli/commit/5b5f311863daa8d6656d9fdb56b1dd58c3493d78))
* add frontend architecture guidance to astrale-domain skill ([f18001d](https://github.com/astrale-os/cli/commit/f18001d24e224da918c3c3edd889e8819586026a))
* add issue-reporting + container-vs-edge skill guidance ([092367f](https://github.com/astrale-os/cli/commit/092367f39442127dc01f969f90f9614293cb793b))
* add Issues-retrospective topics to astrale-domain skill ([#42](https://github.com/astrale-os/cli/issues/42)) ([f3570ef](https://github.com/astrale-os/cli/commit/f3570ef920cada5910d696b747ea14d4449f21b3))
* add no-instance domain validation topic to astrale-domain skill ([#43](https://github.com/astrale-os/cli/issues/43)) ([605ad5c](https://github.com/astrale-os/cli/commit/605ad5c7c28dffcf9879b7ec88b3d92e2f779c6b))
* astrale-domain skill — add when_to_use + scaffold note ([9da89f1](https://github.com/astrale-os/cli/commit/9da89f1e86cf10d595189f32bef76a3ac096cbba))
* **cli:** rename temporal context to history ([620576b](https://github.com/astrale-os/cli/commit/620576b4bd1ac861215fe813945ea251d015926e))
* **cli:** rename temporal context to history ([d020744](https://github.com/astrale-os/cli/commit/d020744b111baef8c64564f42a22c5437ba65f90))
* **domain:** document mounted view requirements ([#74](https://github.com/astrale-os/cli/issues/74)) ([6bf3a98](https://github.com/astrale-os/cli/commit/6bf3a9816762e6132d3d6b41405fcdb16c473be4))
* rename astrale-domain skill name to kebab-case convention ([cb40b16](https://github.com/astrale-os/cli/commit/cb40b16af08db18755f540db0c01b45083f55886))
* require phased Astrale domain creation workflow ([1708af7](https://github.com/astrale-os/cli/commit/1708af757b652709f7e9c747607c1ae3904a3a9f))
* require phased domain creation workflow ([00402b6](https://github.com/astrale-os/cli/commit/00402b65730bd5405adcc902badfa1a4eeaf7039))
* skill — key=value coercion rules ([8eda487](https://github.com/astrale-os/cli/commit/8eda48719181adc82a023d0608ab72e7d4c66e6a))
* skill revisions — [@id](https://github.com/id) gotchas, stdin payloads, cause-chain debug, managed adapter ([8c5145f](https://github.com/astrale-os/cli/commit/8c5145fbc8db0798ec8b7f4f220f8a8ed4008d5d))
* teach issue listing through graph queries ([961de08](https://github.com/astrale-os/cli/commit/961de08576b90526308aeb14f404f42d8a1eb0c3))
* teach issue listing through graph queries ([505f9f1](https://github.com/astrale-os/cli/commit/505f9f119623ef34ceb1ec42d42dc17b33be4001))
* token help says which flows it serves (worker-direct, no .grant) ([33a5552](https://github.com/astrale-os/cli/commit/33a55520fde56a5f0611e321151c3af3115d0351))
* update astrale-domain skill ([e958239](https://github.com/astrale-os/cli/commit/e958239cecbeb0e13316b7d9867e1b34ebbd9126))
* update astrale-domain skill ([dd38678](https://github.com/astrale-os/cli/commit/dd38678526d71161fef7d90613b490bcf911d91f))
* update astrale-domain skill ([31331ec](https://github.com/astrale-os/cli/commit/31331ecf39c976885f97a3d8bb7000bfd523d735))
* update astrale-domain skill ([3558ca6](https://github.com/astrale-os/cli/commit/3558ca625b54755378c402b6e6426461be0b7169))
* update astrale-domain skill ([#44](https://github.com/astrale-os/cli/issues/44)) ([143ddb3](https://github.com/astrale-os/cli/commit/143ddb36a0d49d9a7892da943d34e2e29fdc1de8))
* update shell domain examples ([aea8f23](https://github.com/astrale-os/cli/commit/aea8f23f85183dff74883ef1b7a35b6fdd77dd6b))
* update shell domain examples ([9092315](https://github.com/astrale-os/cli/commit/90923151de49b5ac42f621bfb5a276617c4cab0e))
* update Shell domain search examples ([3aea636](https://github.com/astrale-os/cli/commit/3aea636422b8b4c61e46ecefadb0a8eb63503bab))
* update Shell domain search examples ([ae5e517](https://github.com/astrale-os/cli/commit/ae5e517f671945d168da30a4605f90ac261aa847))

## [0.8.1-alpha.6](https://github.com/astrale-os/cli/compare/cli-v0.8.1-alpha.5...cli-v0.8.1-alpha.6) (2026-08-20)


### ⚠ BREAKING CHANGES

* **commands:** add `astrale introspect`; drop `call --describe`
* **commands:** empty identity home no longer seeds a fake `manager`
* **commands:** `--json`/`--ci`/non-TTY emit structured errors on stderr
* **commands:** `token --json` is `{ token, expiresAt }`; `--ttl` is a positive integer
* **commands:** `--as` cannot be combined with `--creds`


### Features

* **commands:** add `astrale introspect` on the Kernel Schema syscall
* **commands:** identity write commands accept `--json`
* **commands:** `view --list` without a spec lists sessions


### Bug Fixes

* **commands:** map unknown `-i` to `INSTANCE_NOT_FOUND` before Admin exchange
* **commands:** reject method Paths on `get`; denoise schema unless `--schema`
* **commands:** admit `call --dry-run` Paths and prefer key=value over hanging stdin
* **commands:** validate journal `--since`/`--until`/`--cursor` and expand `@self` principal
* **commands:** `update --check` reports the running binary against npm `latest`
* **lib:** drop unused `--offline-ok` / `--log-level` / `--log-format`
* **commands:** Mutation V3 empty operations fail in CLI language

## [0.8.1-alpha.5](https://github.com/astrale-os/cli/compare/cli-v0.8.1-alpha.4...cli-v0.8.1-alpha.5) (2026-08-19)


### ⚠ BREAKING CHANGES

* **commands:** remove `astrale describe`; read one Node with `astrale get`


### Features

* **commands:** remove `astrale describe` in favor of `get`

## [0.8.1-alpha.4](https://github.com/astrale-os/cli/compare/cli-v0.8.1-alpha.3...cli-v0.8.1-alpha.4) (2026-08-19)


### ⚠ BREAKING CHANGES

* **commands:** remove `astrale ls`; list graph neighborhoods with `astrale query`


### Features

* **commands:** remove `astrale ls` in favor of `query`

## [0.8.1-alpha.3](https://github.com/astrale-os/cli/compare/cli-v0.8.1-alpha.2...cli-v0.8.1-alpha.3) (2026-08-19)


### Bug Fixes

* **commands:** admit Kernel journal v2 `occurredAt` records in `astrale logs`
* **commands:** describe callables from the installed Domain schema
* **commands:** send the current remote install syscall from `domain install --direct`
* **commands:** explain that managed `instance list` needs Admin + IdP
* **commands:** reject PatchData on `mutate --dry` with a Mutation V3 error

## [0.8.1-alpha.2](https://github.com/astrale-os/cli/compare/cli-v0.8.1-alpha.1...cli-v0.8.1-alpha.2) (2026-08-19)


### Bug Fixes

* **ci:** resolve unpublished Shell for standalone Studio `bun install`

## [0.8.1-alpha.1](https://github.com/astrale-os/cli/compare/cli-v0.8.1-alpha.0...cli-v0.8.1-alpha.1) (2026-08-19)


### Bug Fixes

* **deps:** decode Kernel V2 explicit edge direction and drop private tmp packs
* **ci:** install build-time Kernel packages before compiling the standalone binary

## [0.8.1-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.8.0-alpha.0...cli-v0.8.1-alpha.0) (2026-07-17)


### Performance Improvements

* defer schema layout bundle ([f9ff7dc](https://github.com/astrale-os/cli/commit/f9ff7dc70a98e366ec06bbfd5b0e98b23e2e5927))
* defer schema layout bundle ([2707642](https://github.com/astrale-os/cli/commit/2707642cb15a0a1713f30d993c8c48cec082ac65))


### Documentation

* update astrale-domain skill ([e958239](https://github.com/astrale-os/cli/commit/e958239cecbeb0e13316b7d9867e1b34ebbd9126))
* update astrale-domain skill ([dd38678](https://github.com/astrale-os/cli/commit/dd38678526d71161fef7d90613b490bcf911d91f))

## [0.8.0-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.7.0-alpha.0...cli-v0.8.0-alpha.0) (2026-07-16)


### Features

* **studio:** add Codex harness and model selection ([027701c](https://github.com/astrale-os/cli/commit/027701c0e274ce503805bc27f8799330fc3f0bfa))


### Bug Fixes

* **view:** resolve packaged viewer from module ([bbf647b](https://github.com/astrale-os/cli/commit/bbf647b34223970e11d5855ec7a9031444b2c160))
* **view:** resolve packaged viewer from module ([d4264f7](https://github.com/astrale-os/cli/commit/d4264f7dd61190d031d8f174952c1334ba32bf1b))

## [0.7.0-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.6.3-alpha.0...cli-v0.7.0-alpha.0) (2026-07-16)


### Features

* **commands:** adopt owned managed instances ([8fbbfd8](https://github.com/astrale-os/cli/commit/8fbbfd8d9beb5af82b915a88d4aa53be9c4bf4a7))
* **commands:** adopt owned managed instances ([a674fbf](https://github.com/astrale-os/cli/commit/a674fbf40fb06a6fba55e5e3a83aabe9395e0261))


### Bug Fixes

* **commands:** clarify installed CLI runtimes ([d0b1f70](https://github.com/astrale-os/cli/commit/d0b1f70cf353300f0a6469888de1cd3bd6bf3128))
* **commands:** clarify published cli runtime (issue iss_90fd577f) ([ae1ea16](https://github.com/astrale-os/cli/commit/ae1ea16553da99b1a881db5ffc3e96fef0642b15))
* **commands:** correct call payload guidance ([1fc9e73](https://github.com/astrale-os/cli/commit/1fc9e738b9089265e463d6ee855b7ee2d309e333))
* **commands:** document call payload inputs (issue iss_60382d35) ([2614053](https://github.com/astrale-os/cli/commit/26140535bebb8f4cafc126a890c1740f720cdff4))
* **commands:** narrow view port lock boundary ([4414821](https://github.com/astrale-os/cli/commit/441482167697b535029be4a8ae25810ae2c21c51))
* **commands:** serialize view port allocation (issue iss_414b7690) ([aa794c0](https://github.com/astrale-os/cli/commit/aa794c0b034512f9a6a08042b6ced70e80776052))
* **commands:** serialize view session port allocation ([90538fb](https://github.com/astrale-os/cli/commit/90538fbcebcad6e81eed8f8771970f72a249d1f8))

## [0.6.3-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.6.2-alpha.0...cli-v0.6.3-alpha.0) (2026-07-15)


### Documentation

* add frontend architecture guidance to astrale-domain skill ([5b5f311](https://github.com/astrale-os/cli/commit/5b5f311863daa8d6656d9fdb56b1dd58c3493d78))
* add frontend architecture guidance to astrale-domain skill ([f18001d](https://github.com/astrale-os/cli/commit/f18001d24e224da918c3c3edd889e8819586026a))
* update Shell domain search examples ([3aea636](https://github.com/astrale-os/cli/commit/3aea636422b8b4c61e46ecefadb0a8eb63503bab))
* update Shell domain search examples ([ae5e517](https://github.com/astrale-os/cli/commit/ae5e517f671945d168da30a4605f90ac261aa847))

## [0.6.2-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.6.1-alpha.0...cli-v0.6.2-alpha.0) (2026-07-15)


### Bug Fixes

* target native issues domain ([09b5e98](https://github.com/astrale-os/cli/commit/09b5e983fe828380c4c8396434ce44b7c1bfdacc))
* target native issues domain ([cd24aaa](https://github.com/astrale-os/cli/commit/cd24aaa7a0846a80934700b94c6d900d50279fcc))


### Documentation

* teach issue listing through graph queries ([961de08](https://github.com/astrale-os/cli/commit/961de08576b90526308aeb14f404f42d8a1eb0c3))
* teach issue listing through graph queries ([505f9f1](https://github.com/astrale-os/cli/commit/505f9f119623ef34ceb1ec42d42dc17b33be4001))

## [0.6.1-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.6.0-alpha.0...cli-v0.6.1-alpha.0) (2026-07-14)


### Bug Fixes

* **deps:** declare msgpackr for package builds ([034ca16](https://github.com/astrale-os/cli/commit/034ca1694faf6ef01af7c9d1f03aaea094a68fd9))
* **deps:** declare package build dependencies ([de35cb5](https://github.com/astrale-os/cli/commit/de35cb53403ba1cfef724a62d2671278e837e77b))

## [0.6.0-alpha.0](https://github.com/astrale-os/cli/compare/cli-v0.5.0-alpha.0...cli-v0.6.0-alpha.0) (2026-07-14)


### Features

* add schema module tests and client package extraction ([5a9831f](https://github.com/astrale-os/cli/commit/5a9831f02e121a57b9bdd076a7657e47eaf8d07b))
* astrale view — single-view sessions in an emulated shell host ([4df3125](https://github.com/astrale-os/cli/commit/4df3125de3e3d8a2a75d28510b197428ff8406cc))
* astrale view — single-view sessions in an emulated shell host ([9f2d855](https://github.com/astrale-os/cli/commit/9f2d8554004254d21c0ab6756a8057a7817e85c3))
* local telemetry — session recorder, harness adapters, opportunistic DX analyzer ([46dbe55](https://github.com/astrale-os/cli/commit/46dbe55f391187792c71c3eb3871cd1fbd3895c0))
* local telemetry — session recorder, harness adapters, opportunistic DX analyzer ([34fe32c](https://github.com/astrale-os/cli/commit/34fe32c35caf2586e00b42c37a287400e709cae5))
* make Studio domain headers draggable ([0a6f502](https://github.com/astrale-os/cli/commit/0a6f502006b2774ededa4f6704f4452d66b2f131))
* studio exports ASTRALE_SESSION; skill end-of-task DX-issue checklist ([8f94fb1](https://github.com/astrale-os/cli/commit/8f94fb1132d9af45446284a1af2433f4d33c0ef9))
* studio exports ASTRALE_SESSION; skill end-of-task DX-issue checklist ([717a612](https://github.com/astrale-os/cli/commit/717a61297d6481e6131aecca71ea4f32c05a853e))
* **studio:** add multi-domain workspaces ([170f0d7](https://github.com/astrale-os/cli/commit/170f0d744bb7454c9d3521f6f833c381640c76e1))
* **studio:** compose multiple domains on canvas ([5bcfb14](https://github.com/astrale-os/cli/commit/5bcfb1407402722e790c8bbaa9fbde3aec9b317f))
* **studio:** guard and resize workspace domains ([84d5801](https://github.com/astrale-os/cli/commit/84d580161b089d090f349abc0bd0bf4f27ca980f))
* unify Studio domain canvas controls ([6144626](https://github.com/astrale-os/cli/commit/6144626cc95efa4f2a1def4ae8ff012607a6ab29))
* **view:** route open intents to associated views ([9f8c2b1](https://github.com/astrale-os/cli/commit/9f8c2b156097eb805a31c15ff2143bfdd5096902))


### Bug Fixes

* analyzer files issues with --ci and plain-ASCII bodies (non-ci hang) ([9534203](https://github.com/astrale-os/cli/commit/9534203e14e936304dadbaed46cd8251fa564972))
* **ci:** restore automated CLI publishing ([ab5d246](https://github.com/astrale-os/cli/commit/ab5d2469bd08bc242335db0caf703f46d04b3381))
* **cli:** keep command timeout defaults ([6554e95](https://github.com/astrale-os/cli/commit/6554e9509e74a6a3ecbf13901f94dd81caed4b8f))
* **commands:** list view candidates before selection ([11be6ba](https://github.com/astrale-os/cli/commit/11be6ba6b0c4d0b0d393b170791a19bd28f9b222))
* **commands:** use semantic admin method paths ([9b5d1b2](https://github.com/astrale-os/cli/commit/9b5d1b2e4e2ab592ee7c046ed9f3293c5b2ec031))
* **commands:** use semantic admin method paths ([a271fbf](https://github.com/astrale-os/cli/commit/a271fbf42e4882fef198fd32fd6bbc6eb63e3484))
* **lib:** keep open-intent tests runtime-independent ([1396af4](https://github.com/astrale-os/cli/commit/1396af44a6982d71e68395c3962d18b9c7734b21))
* **release:** restore automated CLI publishing ([91d0c3e](https://github.com/astrale-os/cli/commit/91d0c3e7b1f658bb5c8f5039d574e589df10723c))
* **studio:** discover local preview packages ([7805fa3](https://github.com/astrale-os/cli/commit/7805fa373f1a296d3a036671579a66cdb02b23aa))
* **studio:** stabilize external workspace frames ([f3e23a0](https://github.com/astrale-os/cli/commit/f3e23a049984ae9ea1645c5878fa0f8f3bfb292c))
* sync standalone lockfile with @astrale-os/shell devDependency ([7b1b3c9](https://github.com/astrale-os/cli/commit/7b1b3c940c34dbcc82f54f806f7a0596fcad36e0))
* sync standalone lockfile with @astrale-os/shell devDependency ([e74f933](https://github.com/astrale-os/cli/commit/e74f9339839d27f3b97679b02a4ca8b3c0dc94a1))
* telemetry paths resolve at call time; test cleanups confined to tmpdir ([d38aecf](https://github.com/astrale-os/cli/commit/d38aecf59707abe88ddc9c87836706b8485d5c92))
* telemetry review pass — bunfs self-spawn, analyzer sandbox, GC, redaction shapes ([5ec0785](https://github.com/astrale-os/cli/commit/5ec07859f99cce9b97fb9d27093647df97b092c0))
* typed fail-fast for unknown -i instances; machine-readable errors in machine mode ([c262b99](https://github.com/astrale-os/cli/commit/c262b99a6acde0f4f9a403734b484ef09f8d475c))
* typed fail-fast for unknown -i instances; machine-readable errors in machine mode ([49f2476](https://github.com/astrale-os/cli/commit/49f2476679b100e16d039717d50aeeb43af23efc))
* **view:** list candidates before selection ([9141b18](https://github.com/astrale-os/cli/commit/9141b1809478ed5111dc70d0ee5f9c313f5f0136))
* **view:** wait for settled captures ([845881d](https://github.com/astrale-os/cli/commit/845881d3afd3be635f4fdb16bdbd29296af4a379))
* **view:** wait for settled one-shot captures ([4677b62](https://github.com/astrale-os/cli/commit/4677b62c72465e7824361b3804967383009e620f))


### Documentation

* add Issues-retrospective topics to astrale-domain skill ([#42](https://github.com/astrale-os/cli/issues/42)) ([f3570ef](https://github.com/astrale-os/cli/commit/f3570ef920cada5910d696b747ea14d4449f21b3))
* add no-instance domain validation topic to astrale-domain skill ([#43](https://github.com/astrale-os/cli/issues/43)) ([605ad5c](https://github.com/astrale-os/cli/commit/605ad5c7c28dffcf9879b7ec88b3d92e2f779c6b))
* update astrale-domain skill ([#44](https://github.com/astrale-os/cli/issues/44)) ([143ddb3](https://github.com/astrale-os/cli/commit/143ddb36a0d49d9a7892da943d34e2e29fdc1de8))
* update shell domain examples ([aea8f23](https://github.com/astrale-os/cli/commit/aea8f23f85183dff74883ef1b7a35b6fdd77dd6b))
* update shell domain examples ([9092315](https://github.com/astrale-os/cli/commit/90923151de49b5ac42f621bfb5a276617c4cab0e))

## 0.4.0-alpha.10 (2026-06-15)

### Public Alpha

* unify instance target resolution across active, named, admin, managed, and direct URL targets
* fix `-i admin` so it selects the configured admin instance instead of probing `/admin/instances/admin`
* document the concrete admin host list method as `ScalewayVPS.list`

## 0.4.0-alpha.9 (2026-06-11)

### Public Alpha

* durable IdP sessions: one login lasts until the IdP ends the session — refreshes serialize on a per-identity file lock, so parallel (agent-driven) commands no longer burn the single-use refresh token
* cache access tokens per audience: alternating commands between instances no longer triggers a refresh per flip (~2x faster on mixed-instance workflows)
* tell transient IdP/network failures apart from a dead grant — only the latter asks for `astrale auth login`
* lazy whoami-backed `@self` for IdP identities
* saga-sized default timeout on `instance create`/`instance delete`

## 0.4.0-alpha.8 (2026-06-08)

### Public Alpha

* publish deterministic standalone builds from CI
* track channel release identity so `astrale update --check` is accurate
* publish current kernel package contracts in the CLI lockfile

## 0.4.0-alpha.7 (2026-06-08)

### Public Alpha

* make WorkOS device login work on fresh script installs without env setup

## 0.4.0-alpha.6 (2026-06-08)

### Public Alpha

* point fresh `instance create` users at `astrale auth login`

## 0.4.0-alpha.5 (2026-06-08)

### Public Alpha

* build Linux release assets with musl targets for Alpine-based sandboxes
* document the `wget` installer path for minimal Linux images

## 0.4.0-alpha.4 (2026-06-08)

### Public Alpha

* add script-only alpha installer and GitHub Releases binary workflow
* add `astrale update` for script-installed CLI binaries
* make `astrale instance create` call admin `Instance.alphaCreate`
* fix standalone `--version` output and exit behavior
