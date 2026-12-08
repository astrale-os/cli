# Third-Party Notices

`@astrale-os/cli` is licensed under the **Apache License 2.0** (see `LICENSE`).

The standalone executable additionally ships a pre-built web client and local
agent-protocol runtime for Domain Studio. Those bundles embed third-party
components. Components whose license requires attribution are listed below.

## Agent Client Protocol runtime

Domain Studio embeds these ACP components:

- **Package:** `@agentclientprotocol/sdk` 2.1.0
  - **License:** Apache License 2.0
  - **Copyright:** © 2025 Zed Industries, Inc. and contributors
  - **Source:** https://github.com/agentclientprotocol/typescript-sdk
- **Package:** `@agentclientprotocol/codex-acp` 2.5.0
  - **License:** Apache License 2.0
  - **Copyright:** © 2025 JetBrains s.r.o.
  - **Source:** https://github.com/agentclientprotocol/codex-acp
- **Package:** `@agentclientprotocol/claude-agent-acp` 0.99.1
  - **License:** Apache License 2.0
  - **Copyright:** © 2025 Zed Industries, Inc. and contributors
  - **Source:** https://github.com/agentclientprotocol/claude-agent-acp
- **Transitive package:** `@openai/codex` 0.165.0
  - **License:** Apache License 2.0
  - **Source:** https://github.com/openai/codex

The Claude adapter also contains `@anthropic-ai/claude-agent-sdk` 0.3.312.
Copyright © Anthropic PBC; all rights reserved. Its use is subject to Anthropic's
[legal and compliance terms](https://code.claude.com/docs/en/legal-and-compliance).

Neither agent CLI is embedded in the executable. On first use, Studio downloads
the platform package pinned by its lockfile from the npm registry
(`@anthropic-ai/claude-agent-sdk-<platform>` for Claude Code, `@openai/codex`
for Codex), verifies its integrity, and runs it with the user's own
authentication. Those packages remain subject to their publishers' terms.

## skills (agent registry compatibility)

- **Project:** `vercel-labs/skills`
- **Compatible version:** `skills@1.5.23`
- **License:** MIT
- **Copyright:** © 2026 Vercel, Inc.
- **Source:** https://github.com/vercel-labs/skills

Astrale derives its global agent names, paths, detection conventions, and v3
lock-file interoperability from this project. Astrale does not embed or execute
the `skills` package.

```text
MIT License

Copyright (c) 2026 Vercel, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## elkjs (Eclipse Layout Kernel for JavaScript)

- **Package:** `elkjs` (used by `@astrale-os/studio`, bundled into `studio/client/dist`)
- **Version:** ^0.11.1
- **License:** Eclipse Public License 2.0 (EPL-2.0)
- **Copyright:** © Kiel University and the ELK contributors
- **Source:** https://github.com/kieler/elkjs
- **License text:** https://www.eclipse.org/legal/epl-2.0/

`elkjs` is used unmodified. Its source is publicly available at the URL above.
This notice is provided to satisfy the attribution requirement of the EPL-2.0;
it does not alter the Apache-2.0 license of `@astrale-os/cli`'s own code.

## brill and en-inflectors (rules reader)

Domain Studio draws its Rules pages with `@astrale-os/visual`, which bundles these packages; they
are bundled into `studio/client/dist` with it.

- **Package:** `brill` 3.1.0
  - **License:** MIT
  - **Copyright:** © 2014 Titus Wormer
  - **Source:** https://github.com/words/brill
- **Package:** `en-inflectors` 1.0.12
  - **License:** MIT
  - **Copyright:** © 2017 Alex Corvi
  - **Source:** https://github.com/finnlp/en-inflectors

`brill`:

```text
(The MIT License)

Copyright (c) 2014 Titus Wormer <tituswormer@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
'Software'), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

`en-inflectors`:

```text
The MIT License (MIT)

Copyright (c) 2017 Alex Corvi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Hanken Grotesk (font)

- **Files:** `hanken-grotesk-latin-wght-normal.woff2`, `hanken-grotesk-latin-ext-wght-normal.woff2`,
  shipped by `@astrale-os/ui` and served by `astrale view` with the node selector
  (`viewer/dist/fonts`)
- **License:** SIL Open Font License 1.1 (OFL-1.1)
- **Copyright:** © 2021 The Hanken Grotesk Project Authors
- **Source:** https://github.com/marcologous/hanken-grotesk
- **License text:** `viewer/dist/fonts/HankenGrotesk-OFL.txt`, shipped beside the fonts

The fonts are distributed unmodified, under their own license.

## Other bundled dependencies

The remaining components bundled in `studio/client/dist` and `viewer/dist` are distributed under
permissive licenses (MIT, Apache-2.0, BSD, ISC), which require only preservation
of their copyright and permission notices. A complete, machine-generated
inventory can be produced at build time via a license-extraction plugin.
