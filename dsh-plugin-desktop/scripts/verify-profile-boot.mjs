/** Headless smoke for the complete published DSH Web profile and renderer manifest. */

import { createRequire, syncBuiltinESMExports } from 'node:module'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os, { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import {
  createLaunchEnvironmentSnapshot,
  DSH_LAUNCH_ENVIRONMENT_KEY,
} from '@deepseek-ai/dsh-launch-environment'
import { installDesktopPnpmRuntime } from '../lib/desktop-runtime-environment.js'
import { installProfilePackageResolver } from '../lib/module-resolution.js'
import { DesktopPluginPackages } from '../lib/plugin-packages.js'
import { prepareDesktopProfile } from '../lib/profile.js'
import { DesktopProfileService } from '../lib/profile-service.js'
import { createDesktopProfileBoot } from '../lib/profile-context.js'

/** Loader entry id of the Desktop shell row, which 0.1.7 uses as its settings namespace. */
const DESKTOP_SETTINGS_ENTRY_ID = 'desktop-shell'
/**
 * The Desktop row as the profile's own patch layer carries it.
 *
 * 0.1.7 keeps persisted settings in that layer, so every write to the document
 * has to restate this entry: a real settings edit rewrites the document around
 * the rows it does not touch, it does not replace them.
 */
const DESKTOP_SHELL_PATCH_ENTRY = Object.freeze({
  id: DESKTOP_SETTINGS_ENTRY_ID,
  name: 'dsh-plugin-desktop',
  config: Object.freeze({ mode: 'advanced' }),
})

const BIN_NAME = 'dsh-plugin-desktop-profile-smoke'
const HOST_SERVICE_PLUGIN_NAME = 'dsh-desktop-host-services-smoke-plugin'
const HOST_SERVICE_PROBE_KEY = 'desktopHostServiceProbe'
let ordinaryBrowserEnabled = false
const BROWSER_ACCESS = Object.freeze({
  get ordinaryBrowserEnabled() { return ordinaryBrowserEnabled },
  rendererHeader: Object.freeze({
    name: 'x-dsh-desktop-renderer',
    value: Buffer.alloc(32, 2).toString('base64url'),
  }),
  setOrdinaryBrowserEnabled(enabled) { ordinaryBrowserEnabled = enabled },
})
const LAN_HTTPS_SNAPSHOT = Object.freeze({
  state: 'inactive',
  actualPort: null,
  addresses: Object.freeze([]),
  caFingerprint: null,
  errorCode: null,
})
const LAN_HTTPS = Object.freeze({
  caCertificate: null,
  attach() {},
  snapshot() { return LAN_HTTPS_SNAPSHOT },
  async setEnabled() { return LAN_HTTPS_SNAPSHOT },
  async stop() { return LAN_HTTPS_SNAPSHOT },
})
const home = mkdtempSync(join(tmpdir(), 'dsh-desktop-profile-'))
// AA 2.0.3+ publishes its per-user bridge endpoint under `userInfo().homedir`
// rather than `DSH_HOME`. Redirect `os.userInfo` and `os.homedir` to the
// isolated smoke directory so `verify:aa` never touches the operator's real
// `~/.agents-anywhere/` or collides with a running Desktop instance.
const realUserInfo = os.userInfo.bind(os)
os.userInfo = options => ({ ...realUserInfo(options), homedir: home })
os.homedir = () => home
syncBuiltinESMExports()
let ctx
let releasePackageResolver
let pnpmRuntime
let mountedSpec
let nativeThemeSource = 'system'
const trayItems = []

try {
  // A 0.1.6 harness home: sections keyed by the old settings namespaces, preset
  // choice under the old field name. `prepareDesktopProfile` migrates it in place
  // before the Loader starts; the settings plugin imports it once the Loader has
  // settled, which is strictly after every plugin has mounted.
  writeFileSync(join(home, 'settings.yaml'), [
    'dsh-desktop:',
    '  mode: advanced',
    'agent-presets:',
    '  default: minimal',
    '',
  ].join('\n'))
  // 0.1.7 resolves Desktop's startup mode from the composed `desktop-shell` row --
  // the bundle default under the profile's own patch layer -- not from the harness
  // home document, which by then may already be `settings.yaml.imported`. Seed the
  // patch layer the way that one-shot import leaves it, which is what every boot
  // after the upgrade reads. Without it this smoke would assert the single
  // pre-import boot, where the window necessarily still opens in compatibility.
  writeFileSync(
    prepareDesktopProfile('1', home, 'win32').profile.patchPath,
    JSON.stringify([DESKTOP_SHELL_PATCH_ENTRY]),
  )
  const aaRequested = process.env.DSH_VERIFY_AA === '1'
  const brokenAa = process.env.DSH_VERIFY_AA_BROKEN === '1'
  // A shared AA directory may already contain settings written by a newer channel.
  const aaSettings = {
    uvPath: '', uvPypiIndexUrl: '', uvPythonInstallMirror: '', syncIntervalSeconds: 37,
  }
  if (aaRequested && !brokenAa) {
    // Older releases left an installation projection above the active Profile.
    // Its lexically larger build hash must not override the current AA artifact,
    // including during rc.2's compatibility preflight before Loader starts.
    const aaPackage = '@agents-anywhere/dsh-bridge-next'
    const installedManifest = createRequire(import.meta.url).resolve(`${aaPackage}/package.json`)
    const stalePackage = join(home, 'profiles', 'node_modules', aaPackage)
    mkdirSync(stalePackage, { recursive: true })
    const staleManifest = JSON.parse(readFileSync(installedManifest, 'utf8'))
    staleManifest.version = '0.1.0-dev.0.desktop.ca022d9286dd0.rc4b2a1d2'
    staleManifest.peerDependencies['@deepseek-ai/dsh-session'] = '0.1.5-rc.2'
    writeFileSync(join(stalePackage, 'package.json'), JSON.stringify(staleManifest))
    cpSync(new URL('./cordis.patch.yml', pathToFileURL(installedManifest)), join(stalePackage, 'cordis.patch.yml'))
    mkdirSync(join(stalePackage, 'lib', 'bundled-connector'), { recursive: true })
    writeFileSync(join(stalePackage, 'lib', 'bundled-connector', 'pyproject.toml'), '')
    mkdirSync(join(home, 'aa-smoke-state'))
    writeFileSync(join(home, 'aa-smoke-state', 'connector-settings.json'), JSON.stringify(aaSettings))
  }
  if (brokenAa) {
    const initial = prepareDesktopProfile('1', home, 'win32')
    const brokenPackage = join(initial.profile.dir, 'node_modules', '@agents-anywhere', 'dsh-bridge-next')
    mkdirSync(brokenPackage, { recursive: true })
    writeFileSync(join(brokenPackage, 'package.json'), JSON.stringify({
      name: '@agents-anywhere/dsh-bridge-next', version: '99.0.0',
      dsh: { bundle: { patch: './missing.patch.yml' } },
    }))
  }
  const prepared = prepareDesktopProfile('1', home, 'win32', undefined, undefined, undefined, { aaEnabled: aaRequested })
  if (brokenAa && (!prepared.aaFailure || prepared.aaEnabled)) throw new Error('Broken AA bundle did not fail closed')
  const hostServicePluginDir = join(
    prepared.profile.dir,
    'node_modules',
    HOST_SERVICE_PLUGIN_NAME,
  )
  mkdirSync(join(prepared.profile.dir, 'node_modules'), { recursive: true })
  cpSync(
    fileURLToPath(new URL('../tests/fixtures/desktop-host-services-smoke-plugin/', import.meta.url)),
    hostServicePluginDir,
    { recursive: true, force: false, errorOnExist: true },
  )
  const studioUi = process.argv.includes('--studio-ui')
  const researchRoot = join(home, 'studio-research')
  prepared.overlays = [
    { insert: [{ id: 'desktop-host-services-smoke-plugin', name: HOST_SERVICE_PLUGIN_NAME }] },
    // Never let a first-use browser fixture resolve the operator's Documents.
    { id: 'workspace-controller', config: { documentsDirectory: join(home, 'Documents') } },
    ...(studioUi ? [{ id: 'pm-research', config: { dataRoot: researchRoot } }] : []),
    // The smoke's explicit Profile home must also own account credentials.
    { id: 'credentials', config: { dshHome: home } },
    // Isolate the bridge from the operator's real AA account on every reload.
    ...(prepared.aaEnabled ? [{ id: 'agents-anywhere-bridge-next', config: {
      dshHome: home, stateRoot: join(home, 'aa-smoke-state'), uvPath: 'uv',
    } }] : []),
  ]
  const patches = [...prepared.patches, ...prepared.overlays]
  const packageRoot = new URL('../', import.meta.url)
  const pnpmBinPath = fileURLToPath(new URL('node_modules/pnpm/bin/pnpm.mjs', packageRoot))
  const electronVersion = JSON.parse(
    readFileSync(new URL('node_modules/electron/package.json', packageRoot), 'utf8'),
  ).version
  pnpmRuntime = installDesktopPnpmRuntime({
    platform: process.platform,
    appExecutable: process.execPath,
    pnpmBinPath,
    electronVersion,
    stateDir: join(home, 'runtime-commands'),
    environment: process.env,
  })
  releasePackageResolver = installProfilePackageResolver(prepared.bareModuleBaseUrl)
  const runtime = {
    platform: 'win32',
    locale: 'en',
    updates: {
      isPackaged: false,
      canDownload: true,
      currentVersion: '2.0.0',
      statePath: join(home, 'update-state.json'),
      request: async () => { throw new Error('profile smoke must not perform update requests') },
      confirmDownload: async () => false,
      showManualCheckResult: async () => {},
      downloadAndOpen: async () => {},
      notify: () => {},
    },
    schedule(spec) {
      mountedSpec = spec
      return async () => {}
    },
    async mountScheduled() {
      if (mountedSpec === undefined) throw new Error('desktop shell was not registered')
      runtime.setLocalePreference(mountedSpec.readLocalePreference())
      nativeThemeSource = mountedSpec.readThemeSource()
    },
    show() {},
    registerTrayItem(item) {
      trayItems.push(item)
      return {
        refresh() {},
        dispose() {
          const index = trayItems.indexOf(item)
          if (index >= 0) trayItems.splice(index, 1)
        },
      }
    },
    openTerminal() {},
    setLocalePreference(preference) { runtime.locale = preference ?? 'en' },
    setThemeSource(source) { nativeThemeSource = source },
    async requestRestart() {},
    prepareToQuit() {},
  }
  const pnpmBootstrap = {
    activeProfileName: 'desktop',
    activeProfileDir: prepared.profile.dir,
    homeDir: prepared.homeDir,
    appExecutable: process.execPath,
    pnpmBinPath,
    electronVersion,
    nodeBinDir: pnpmRuntime.nodeBinDir,
    nodeShimPath: pnpmRuntime.nodeShimPath,
    clearEnvironmentPath: pnpmRuntime.clearEnvironmentPath,
    dshBootstrapPath: fileURLToPath(new URL('../lib/desktop-cli.js', import.meta.url)),
  }
  const profileBoot = createDesktopProfileBoot(prepared, pnpmBootstrap)
  ctx = await boot(
    BIN_NAME,
    prepared.rootConfig,
    patches,
    async (host) => {
      profileBoot.prepare(host)
      // Match the public resolver path used by packaged Electron.
      host.loader.internal = undefined
      await host.plugin(DesktopPluginPackages)
      host.provide(DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot([]))
      host.provide('desktopBrowserAccess', BROWSER_ACCESS)
      host.provide('desktopLanHttps', LAN_HTTPS)
      host.provide('desktopRuntime', runtime)
      host.provide('desktopPnpmBootstrap', pnpmBootstrap)
      await host.plugin(DesktopProfileService, {
        current: {
          name: 'desktop',
          dir: prepared.profile.dir,
        },
        list: () => [{
          name: 'desktop',
          dir: prepared.profile.dir,
          exists: true,
          bundles: prepared.profile.layers.map(layer => layer.packageName),
          webCapable: true,
        }],
        persistSelection: () => {},
        requestRestart: () => {},
      })
      provideCmdline(host, {
        args: ['--host', '127.0.0.1', '--port', '0'],
        exit: () => {},
      })
    },
    prepared.bareModuleBaseUrl,
  )
  profileBoot.markReady()
  await runtime.mountScheduled()

  if (ctx.get('desktopPnpm') === undefined) {
    throw new Error('assembled desktop profile is missing the desktop pnpm Host capability')
  }
  if (ctx.desktopProfiles.current.name !== 'desktop'
    || ctx.desktopProfiles.current.dir !== prepared.profile.dir) {
    throw new Error('assembled desktop profile service has the wrong active identity')
  }
  const agentPresets = ctx.get('agentPresets')
  if (agentPresets === undefined) {
    throw new Error('assembled Windows profile is missing the agent preset roster')
  }
  const presetIds = (await agentPresets.list()).map(preset => preset.id)
  if (!presetIds.includes('minimal') || !presetIds.includes('standard')) {
    throw new Error(`assembled Windows profile exposes unexpected presets: ${presetIds.join(', ')}`)
  }
  // The six prebuilt polymer experts must be selectable in every desktop profile,
  // and each isolated preset tree must mount the complete standard tool surface.
  const presetCompositions = await agentPresets.compositionInventory()
  const toolsService = ctx.get('tools')
  if (toolsService === undefined) {
    throw new Error('assembled desktop profile is missing the tool registry')
  }
  const standardScope = await agentPresets.acquireScope('standard')
  let standardTools
  try {
    standardTools = new Set(toolsService.schemas(standardScope.key).map(tool => tool.name))
  } finally {
    await standardScope[Symbol.asyncDispose]()
  }
  const requiredPresetPlugins = [
    '@deepseek-ai/dsh-persona',
    '@deepseek-ai/dsh-agent-instructions',
    '@deepseek-ai/dsh-tool-fs',
    '@deepseek-ai/dsh-tool-fs-search',
    '@deepseek-ai/dsh-tool-jobs',
    '@deepseek-ai/dsh-tool-schedule',
    '@deepseek-ai/dsh-skill-filesystem',
    '@deepseek-ai/dsh-tool-skill',
    '@deepseek-ai/dsh-plan-mode',
    '@deepseek-ai/dsh-compaction-basic',
    '@deepseek-ai/dsh-tool-subagent',
    '@deepseek-ai/dsh-tool-todo',
    '@deepseek-ai/dsh-tool-web',
    '@deepseek-ai/dsh-tool-present',
  ]
  for (const polymerPreset of [
    'polymer-scientist',
    'polymer-physicist',
    'polymer-characterization',
    'polymer-modeler',
    'polymer-literature',
    'polymer-reviewer',
  ]) {
    if (!presetIds.includes(polymerPreset)) {
      throw new Error(`assembled desktop profile is missing the ${polymerPreset} expert preset`)
    }
    const composition = presetCompositions.find(entry => entry.id === polymerPreset)
    if (composition === undefined || composition.broken !== undefined) {
      throw new Error(`assembled desktop profile cannot compose ${polymerPreset}: ${composition?.broken ?? 'missing'}`)
    }
    const enabledModules = new Set(composition.rows
      .filter(row => row.enabled !== false)
      .map(row => row.moduleName))
    for (const requiredPlugin of requiredPresetPlugins) {
      if (!enabledModules.has(requiredPlugin)) {
        throw new Error(`${polymerPreset} is missing the enabled plugin ${requiredPlugin}`)
      }
    }
    if (!enabledModules.has(process.platform === 'win32'
      ? '@deepseek-ai/dsh-tool-pwsh'
      : '@deepseek-ai/dsh-tool-bash')) {
      throw new Error(`${polymerPreset} exposes no shell plugin on ${process.platform}`)
    }
    const scope = await agentPresets.acquireScope(polymerPreset)
    try {
      const toolNames = new Set(toolsService.schemas(scope.key).map(tool => tool.name))
      // The standard preset is the capability baseline: every polymer expert
      // must expose the same tool calls, not a curated subset.
      const missing = [...standardTools].filter(name => !toolNames.has(name)).sort()
      if (missing.length > 0) {
        throw new Error(`${polymerPreset} is missing standard tools: ${missing.join(', ')}`)
      }
    } finally {
      await scope[Symbol.asyncDispose]()
    }
  }
  // Shipped research plugins must mount with their tools visible in the
  // global registry (cognition-engine memory, partitioned knowledge base,
  // literature library, cite-verify) and their skills in the registry.
  const globalTools = () => new Set(toolsService.schemas().map(tool => tool.name))
  const requiredShippedTools = [
    'cognition_context',
    'cognition_remember',
    'cognition_recall',
    'kb_ingest',
    'kb_search',
    'kb_rag',
    'pm_kb_note',
    'lit_import',
    'lit_find',
    'cite_verify',
    'delegate_agent',
    'ctx_budget',
    'ctx_budget_sweep',
    'ctx_budget_skills',
    'ctx_budget_tools',
    'zotero_search',
    'zotero_fulltext',
    'lit_search',
    'lit_sufficiency',
    'pyenv_discover',
    'doc_route',
    'pdf_markdown',
    'ask_advisor',
    'domain_list',
    'domain_route',
    'domain_scope',
    'domain_remember',
    'domain_recall',
    'mind_source',
    'mind_learn',
    'mind_recall',
    'mind_reflect',
    'mind_get',
    'mind_apply',
    'mind_update',
    'mind_review',
    'mind_synthesize',
    'mind_stats',
  ]
  let toolSet = globalTools()
  const deadlineShippedTools = Date.now() + 20_000
  while (Date.now() < deadlineShippedTools
    && !requiredShippedTools.every(name => toolSet.has(name))) {
    await delay(200)
    toolSet = globalTools()
  }
  const missingShipped = requiredShippedTools.filter(name => !toolSet.has(name))
  if (missingShipped.length > 0) {
    throw new Error(`shipped research plugins are missing tools: ${missingShipped.join(', ')}; visible: ${[...toolSet].sort().slice(0, 60).join(', ')}`)
  }
  // Polymer methodology skills register asynchronously through pm-research.
  const skills = ctx.get('skills')
  if (skills === undefined) {
    throw new Error('assembled desktop profile is missing the skill registry')
  }
  const requiredSkills = [
    'polymer-physics',
    'pva-oblique-stretching',
    'mechanism-discovery',
    'experiment-design',
    'lit-library',
    'kb-grounded-answer',
    'polymer-chief-route',
    'data-analysis',
    'python-env',
    'doc-routing',
    'domain-routing',
    'research-mind',
  ]
  const skillsDeadline = Date.now() + 15_000
  let skillNames = []
  while (Date.now() < skillsDeadline) {
    const rawSnapshot = skills.snapshot !== undefined ? await skills.snapshot() : await skills.list()
    skillNames = (Array.isArray(rawSnapshot) ? rawSnapshot : rawSnapshot.skills).map(skill => skill.name)
    if (requiredSkills.every(name => skillNames.includes(name))) break
    await delay(100)
  }
  for (const polymerSkill of requiredSkills) {
    if (!skillNames.includes(polymerSkill)) {
      throw new Error(`assembled desktop profile is missing the ${polymerSkill} skill`)
    }
  }
  // The legacy import runs off `loader.await()`, so the preset choice lands after
  // this profile has finished mounting. Waiting for it here is what proves the
  // section and field renames reached a namespace the settings service accepts.
  const importDeadline = Date.now() + 15_000
  while (agentPresets.defaultId !== 'minimal' && Date.now() < importDeadline) await delay(50)
  if (agentPresets.defaultId !== 'minimal') {
    throw new Error(`assembled Windows profile selected unexpected default ${agentPresets.defaultId}`)
  }
  const minimalPreset = await agentPresets.resolve('minimal')
  if (minimalPreset.id !== 'minimal') {
    throw new Error(`assembled Windows profile remapped minimal preset to ${minimalPreset.id}`)
  }
  if (ctx.get('pluginManager') === undefined) {
    throw new Error('Desktop Profile did not activate the official plugin manager')
  }
  // Resolve AND mount Creator: discovery alone cannot catch missing Host services.
  // 0.1.7 replaced `standingKeyFor` with `acquireScope`, a disposable revision
  // lease: the composition is mounted at registration and the lease still throws
  // `agent-preset/invalid` when that mount is unusable, which is what we assert.
  await (await agentPresets.acquireScope('cordis'))[Symbol.asyncDispose]()
  if ((await ctx.get('pluginManager').listPlugins()).length === 0) {
    throw new Error('Official plugin manager cannot inspect the Desktop composition')
  }
  // The official metadata reader must reach installation packages through the Desktop resolver.
  const inspectorMeta = ctx.get('pluginPackages')?.metaOf('@deepseek-ai/dsh-experimental-inspector', ctx.baseUrl)
  if (typeof inspectorMeta?.title !== 'object' || inspectorMeta.error !== undefined) {
    throw new Error(`Official plugin metadata is unavailable to the Desktop Host: ${JSON.stringify(inspectorMeta)}`)
  }
  // Exercise the actual Profile watcher twice, rather than invoking our reader
  // directly. Both generations must preserve the Desktop layers and fixture.
  const reloadProbePath = join(home, 'reload-probe.mjs')
  writeFileSync(reloadProbePath, "export function apply(ctx, config) { ctx.provide('desktopReloadProbe', config.value) }\n")
  for (const value of aaRequested ? [1] : [1, 2]) {
    writeFileSync(prepared.profile.patchPath, JSON.stringify([DESKTOP_SHELL_PATCH_ENTRY, { insert: [{
      id: 'desktop-reload-probe', name: pathToFileURL(reloadProbePath).href, config: { value },
    }] }]))
    const deadline = Date.now() + 15_000
    while (ctx.get('desktopReloadProbe') !== value && Date.now() < deadline) await delay(50)
    if (ctx.get('desktopReloadProbe') !== value) {
      throw new Error(`Profile HMR failed to activate generation ${value}`)
    }
  }
  if (ctx.get('desktopRuntime') !== runtime || ctx.get('pluginManager') === undefined) {
    throw new Error('Profile reload lost Desktop or plugin-manager services')
  }
  await (await ctx.agentPresets.acquireScope('cordis'))[Symbol.asyncDispose]()
  const hostServiceProbe = ctx.get(HOST_SERVICE_PROBE_KEY)
  if (hostServiceProbe?.current?.name !== 'desktop'
    || hostServiceProbe.current.dir !== prepared.profile.dir
    || hostServiceProbe.pnpm?.serviceName !== 'desktopPnpm'
    || hostServiceProbe.pnpm.lookupRun !== 'function'
    || hostServiceProbe.pnpm.run !== 'function') {
    throw new Error(
      `profile-local Host service plugin produced an unexpected probe: ${JSON.stringify(hostServiceProbe)}`,
    )
  }

  const picker = ctx.directoryPicker.capability()
  if (picker.kind !== 'browse') {
    throw new Error(`assembled Windows profile selected ${picker.kind} directory picker`)
  }
  const listing = await picker.list(home)
  if (listing.path !== home) {
    throw new Error(`assembled Windows browse picker listed ${listing.path} instead of ${home}`)
  }

  const expectedUrl = `http://127.0.0.1:${String(ctx.webServer.port)}/?dsh-desktop-mode=advanced&dsh-desktop-platform=win32&dsh-desktop-version=2.0.0&dsh-desktop-material=off`
  if (mountedSpec?.url !== expectedUrl) {
    throw new Error(`desktop plugin produced an unexpected renderer URL: ${String(mountedSpec?.url)}`)
  }
  if (mountedSpec?.mode !== 'advanced') {
    throw new Error(`desktop plugin produced an unexpected shell mode: ${String(mountedSpec?.mode)}`)
  }
  if (mountedSpec?.rendererAccessHeader !== BROWSER_ACCESS.rendererHeader) {
    throw new Error('assembled profile did not preserve the launcher browser capability')
  }
  // pm-research domain surface: renderer-authenticated health probe plus an
  // unauthenticated denial from the desktop browser gate.
  const pmHealth = await fetch(`http://127.0.0.1:${String(ctx.webServer.port)}/pm/health`, {
    headers: { [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value },
  })
  if (!pmHealth.ok) {
    throw new Error(`pm-research /pm/health answered ${String(pmHealth.status)} for the renderer`)
  }
  const pmHealthPayload = await pmHealth.json()
  if (pmHealthPayload?.service !== 'pm-research' || pmHealthPayload?.ok !== true) {
    throw new Error(`pm-research /pm/health returned an unexpected payload: ${JSON.stringify(pmHealthPayload)}`)
  }
  if (!pmHealthPayload.capabilities?.includes('/pm/overview')) {
    throw new Error(`pm-research /pm/health did not advertise /pm/overview: ${JSON.stringify(pmHealthPayload.capabilities)}`)
  }
  if (!pmHealthPayload.tools?.includes('pm_sim_crystallization')) {
    throw new Error('pm-research /pm/health did not advertise the simulation tool surface')
  }
  if (!pmHealthPayload.tools?.includes('pm_literature_search')) {
    throw new Error('pm-research /pm/health did not advertise the literature tool surface')
  }
  // The blank-home pulse reads the same stores; a missing route would silently
  // leave the product surface in its loading state.
  const pmOverview = await fetch(`http://127.0.0.1:${String(ctx.webServer.port)}/pm/overview`, {
    headers: { [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value },
  })
  if (!pmOverview.ok) {
    throw new Error(`pm-research /pm/overview answered ${String(pmOverview.status)} for the renderer`)
  }
  const pmOverviewPayload = await pmOverview.json()
  if (pmOverviewPayload?.ok !== true
    || typeof pmOverviewPayload?.data?.totals?.evidence !== 'number'
    || typeof pmOverviewPayload?.data?.sim?.analytic !== 'boolean'
    || typeof pmOverviewPayload?.data?.sim?.md !== 'boolean') {
    throw new Error(`pm-research /pm/overview returned an unexpected payload: ${JSON.stringify(pmOverviewPayload)}`)
  }
  const pmDenied = await fetch(`http://127.0.0.1:${String(ctx.webServer.port)}/pm/health`)
  if (pmDenied.status !== 403) {
    throw new Error(`pm-research /pm/health answered ${String(pmDenied.status)} without a renderer token`)
  }
  if (nativeThemeSource !== 'system') {
    throw new Error(`desktop plugin produced an unexpected native theme source: ${nativeThemeSource}`)
  }
  // 0.1.7 keys live configuration by Loader entry id and serves it from the
  // describe face; `settings.get(namespace)` was the 0.1.5 surface.
  const desktopSettings = ctx.settings.describe()
    .find(entry => String(entry.ns) === DESKTOP_SETTINGS_ENTRY_ID)?.value
  if (desktopSettings?.mode !== 'advanced') {
    throw new Error('assembled Host settings are missing the advanced desktop-shell mode')
  }
  if (!trayItems.some(item => item.label() === 'Check for Updates…')) {
    throw new Error('assembled desktop profile is missing the update tray command')
  }
  if (process.platform !== 'linux'
    && !trayItems.some(item => item.label() === 'Open PolyMechanism Terminal')) {
    throw new Error('assembled desktop profile is missing the terminal tray command')
  }
  const profileMenu = trayItems.find(item => item.label() === 'Profile: desktop')
  if (profileMenu?.submenu?.()[0]?.label() !== 'desktop') {
    throw new Error('assembled desktop profile is missing the active profile tray submenu')
  }
  const unauthenticated = await fetch(expectedUrl, {
    headers: {
      [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value,
    },
  })
  await unauthenticated.body?.cancel()
  if (unauthenticated.status !== 401) {
    throw new Error(
      `assembled Web root accepted a renderer without browser authentication: HTTP ${String(unauthenticated.status)}`,
    )
  }
  if (typeof mountedSpec?.authenticationUrl !== 'string') {
    throw new Error('desktop plugin did not provide an authentication URL')
  }
  const authenticationUrl = new URL(mountedSpec.authenticationUrl)
  const rendererUrl = new URL(expectedUrl)
  const authenticationTokens = authenticationUrl.searchParams.getAll('token')
  if (authenticationUrl.origin !== rendererUrl.origin
    || authenticationUrl.pathname !== '/'
    || authenticationUrl.hash !== ''
    || [...authenticationUrl.searchParams.keys()].some(key => key !== 'token')
    || authenticationTokens.length !== 1
    || !/^[A-Za-z0-9_-]{43}$/u.test(authenticationTokens[0])) {
    throw new Error(`desktop plugin produced an invalid authentication URL: ${authenticationUrl.href}`)
  }
  const exchange = await fetch(authenticationUrl, {
    headers: {
      [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value,
    },
    redirect: 'manual',
  })
  await exchange.body?.cancel()
  // 0.1.7 redirects document-relative (`./`, `dsh-client-connection/lib/index.js:405`)
  // rather than to the site root, so the exchange survives a mounted base path.
  if (exchange.status !== 303 || exchange.headers.get('location') !== './') {
    throw new Error(
      `browser authentication exchange returned HTTP ${String(exchange.status)} instead of a document-relative redirect`,
    )
  }
  const setCookie = exchange.headers.get('set-cookie')
  const cookie = setCookie?.split(';', 1)[0]
  if (cookie === undefined || cookie.length === 0) {
    throw new Error('browser authentication exchange did not mint a cookie')
  }
  const response = await fetch(expectedUrl, {
    headers: {
      [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value,
      Cookie: cookie,
    },
  })
  const html = await response.text()
  if (process.argv.includes('--onboarding')) {
    const { verifyDesktopOnboardingBrowser } = await import('../../scripts/verify-desktop-onboarding-browser.mjs')
    await verifyDesktopOnboardingBrowser({
      url: expectedUrl, cookie,
      headers: { [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value },
    })
  }
  if (studioUi) {
    const { seedStudioResearch, verifyDesktopStudioBrowser } = await import('./verify-studio-browser.mjs')
    const fixture = await seedStudioResearch(researchRoot)
    const workspacePath = join(home, 'studio-smoke-workspace')
    mkdirSync(workspacePath, { recursive: true })
    const { workspace } = await ctx.workspaceController.create({ path: workspacePath })
    await ctx.sessionController.create({ workspaceId: workspace.id, agentPreset: 'minimal' })
    await verifyDesktopStudioBrowser({
      url: expectedUrl, cookie, fixture,
      headers: { [BROWSER_ACCESS.rendererHeader.name]: BROWSER_ACCESS.rendererHeader.value },
    })
  }
  if (response.status !== 200) {
    throw new Error(`assembled Web root returned HTTP ${String(response.status)}`)
  }
  const bootMatch = html.match(/(?:window\.__DSH_BOOT__|globalThis\["__DSH_BOOT__"\]) = (\{.*?\})<\/script>/u)
  if (bootMatch?.[1] === undefined) {
    throw new Error('assembled Web root is missing window.__DSH_BOOT__')
  }
  const graph = JSON.parse(bootMatch[1])
  const ids = new Set(graph.entries.map(entry => entry.id))
  const aaEnabled = aaRequested && !brokenAa
  if (ids.has('@agents-anywhere/dsh-bridge-next') !== aaEnabled) throw new Error('AA client graph does not match explicit selection')
  if (aaEnabled && (!ctx.get('agentsAnywhereRuntime') || !ctx.get('agentsAnywhereOnboarding'))) {
    throw new Error('AA Host services did not activate in the actual Desktop profile')
  }
  if (aaEnabled) {
    // AA 2.1.0+ publishes a fixed per-user manager lease that DSH_HOME does not
    // move, so the isolated Profile home is not where the Connector looks.
    const managerLock = join(userInfo().homedir, '.agents-anywhere', 'dsh-bridge', '.manager-lock.json')
    const runtimeStatus = ctx.get('agentsAnywhereRuntime').status()
    if (runtimeStatus.state !== 'ready') {
      throw new Error(`AA local runtime is ${String(runtimeStatus.state)}: ${String(runtimeStatus.message)}`)
    }
    if (!existsSync(managerLock)) throw new Error('AA did not publish its per-user bridge manager lock')
    if (JSON.parse(readFileSync(managerLock, 'utf8')).pid !== process.pid) {
      throw new Error('AA bridge manager lock belongs to another process; quit any running Desktop with AA enabled')
    }
    const snapshot = await ctx.get('agentsAnywhereOnboarding').inspect()
    if (snapshot.account) throw new Error('A fresh Profile inherited an AA account')
    for (const [key, value] of Object.entries(aaSettings)) {
      if (snapshot.connector.settings[key] !== value) {
        throw new Error(`AA did not preserve the shared connector setting ${key}`)
      }
    }
    const uvSuffix = join('node_modules', '@dataiku', `uv-${process.platform}-${process.arch}`, 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv')
    if (!snapshot.connector.resolvedUvPath?.endsWith(uvSuffix)) {
      throw new Error('AA must resolve bundled uv instead of falling back to the operator PATH')
    }
    const uvVersion = execFileSync(snapshot.connector.resolvedUvPath, ['--version'], { encoding: 'utf8', timeout: 10_000 })
    if (!/^uv \d+\./u.test(uvVersion)) throw new Error('Bundled AA uv did not return a version')
  }
  for (const id of [
    'dsh-plugin-desktop',
    '@deepseek-ai/dsh-client-file-upload',
    '@deepseek-ai/dsh-client-shortcuts',
    '@deepseek-ai/dsh-client-ui-shortcuts',
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-sidebar',
    '@deepseek-ai/dsh-client-ui-directory-picker-browse',
  ]) {
    if (!ids.has(id)) {
      throw new Error(
        `assembled advanced Web graph is missing ${id}; received ${[...ids].sort().join(', ')}`,
      )
    }
  }
  for (const id of [
    '@deepseek-ai/dsh-client-ui-layout',
    '@deepseek-ai/dsh-client-ui-directory-picker-native',
  ]) {
    if (ids.has(id)) throw new Error(`assembled advanced Web graph unexpectedly includes ${id}`)
  }
  process.stdout.write('verify-profile-boot: Creator, plugin manager and two Profile HMR generations passed\n')
} finally {
  await ctx?.fiber.dispose()
  releasePackageResolver?.()
  pnpmRuntime?.dispose()
  try {
    rmSync(home, { recursive: true, force: true })
  } catch (cleanupCause) {
    // A third-party plugin may keep a handle open past disposal; the smoke
    // result must not be masked by a leftover temp directory.
    process.stdout.write(`verify-profile-boot: warning: temp home cleanup failed: ${cleanupCause instanceof Error ? cleanupCause.message : String(cleanupCause)}\n`)
  }
}
