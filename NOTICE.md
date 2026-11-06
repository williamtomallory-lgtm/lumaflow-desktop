# Third-party components

This repository contains the LumaFlow local-service implementation, UI additions, branding, and scripts used to construct an independently operated local build.

The original desktop application, its extracted application/runtime code, its native bridge sources, Electron, Node.js, and FreeLLMAPI are not included in this source release. Building requires a separately obtained original application matching the reviewed 1.0.45 artifact. The scripts operate on a local copy and retain the original installation.

No license to third-party application code is granted by this repository. Third-party components retain their respective copyright and license terms. This private release does not assign an open-source license to the whole derived application.

Development dependencies are listed in package.json and package-lock.json. Consult each dependency's own license before redistribution. Personal data, credentials, user-uploaded workbooks, and customer records are excluded from this repository.

Selected design analyses from VoltAgent/awesome-design-md (commit fcc70284932276d085f01ef9f83edde90b1258cb) are included under their MIT license in docs/design-sources/LICENSE. These are third-party analyses of public interfaces and do not confer ownership of those companies' visual identities.

Windows executable resources are updated with the separately downloaded Electron rcedit v2.0.0 utility (https://github.com/electron/rcedit). Its executable is excluded from this repository. The reviewed x64 binary SHA-256 is 3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a.

Optional project-owned Laya runtime and model artifacts retain the official Laya/Convai Innovations Apache-2.0 notices, CPython license, PyTorch license, and installed package license metadata. Model and runtime sources and checksums are recorded inside their separate distribution artifacts; they are not committed to the source repository.
