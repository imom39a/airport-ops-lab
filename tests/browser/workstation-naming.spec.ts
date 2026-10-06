import { test, expect, type Page } from '@playwright/test';
import { start, openPnr, openGate, password, workspaceTask, snapshot, invite, holdNextRequest, control, ready, scan } from './helpers';

test('portable client setup confirms a durable name across Home, Lobby, Gate and refresh', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await page.getByLabel('Portable profile label').fill('Roaming demo');
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  const name = await page.getByLabel('Current client', { exact: true }).locator('code').innerText();
  expect(name).toMatch(/^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/);
  expect(name).toHaveLength(14);
  await page.getByRole('button', { name: 'Close client setup', exact: true }).click();
  await openPnr(page, 'LAB100');
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(name);
  await openGate(page);
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(name);
  await page.reload();
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(name);
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Roaming demo');
  await page.getByLabel('Client friendly label', { exact: true }).fill('Unsent newer label');
  await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
  await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Unsent newer label');
});

test('two tabs share the profile label without replacing a newer unsaved draft', async ({ page, context }) => {
  const firstRegistration = page.waitForResponse(response => response.url().endsWith('/workstations') && response.request().method() === 'POST');
  await start(page);
  const firstWorkstation = (await (await firstRegistration).json()).workstationId;
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await page.getByLabel('Portable profile label').fill('Shared original label');
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  const code = await page.getByLabel('Current client', { exact: true }).locator('code').innerText();
  await page.getByLabel('Client friendly label', { exact: true }).fill('Newer unsaved draft');
  const sibling = await context.newPage();
  const siblingRegistration = sibling.waitForResponse(response => response.url().endsWith('/workstations') && response.request().method() === 'POST');
  await sibling.goto('/');
  await expect(sibling.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(code);
  const siblingWorkstation = (await (await siblingRegistration).json()).workstationId;
  expect(siblingWorkstation).not.toBe(firstWorkstation);
  const authorizedRegistrations = (await (await page.request.get('/api/v1/session')).json()).workstations;
  expect(authorizedRegistrations.map((registration: { workstationId: string }) => registration.workstationId)).toEqual(expect.arrayContaining([firstWorkstation, siblingWorkstation]));
  await sibling.getByRole('button', { name: 'Client setup', exact: true }).click();
  await sibling.getByLabel('Client friendly label', { exact: true }).fill('Confirmed shared label');
  await sibling.getByRole('button', { name: 'Save client profile', exact: true }).click();
  await expect(sibling.getByText('Client profile saved.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Confirmed shared label');
  await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Newer unsaved draft');
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(code);
  await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('This profile changed');
  await expect(sibling.getByLabel('Current client', { exact: true })).toContainText('Confirmed shared label');
  await sibling.close();
});

test('a confirmed profile save remains confirmed when context refresh fails', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await registerPortable(page, 'Before confirmed save');
  await associatePortable(page);
  let refreshFailure: 'network' | 'server' | null = null;
  await page.route('**/client-naming', async route => {
    if (refreshFailure === 'network') await route.abort('failed');
    else if (refreshFailure === 'server') await route.fulfill({ status: 503, json: { error: { code: 'REFRESH_UNAVAILABLE', message: 'Registry refresh temporarily unavailable.' } } });
    else await route.continue();
  });
  for (const failure of ['server', 'network'] as const) {
    await page.route('**/client-naming/profiles/*/update', async route => {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      refreshFailure = failure;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.getByLabel('Client friendly label', { exact: true }).fill(`Confirmed ${failure} label`);
    await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
    await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('confirmed');
    await expect(page.getByRole('alert')).toContainText('Refresh client context');
    await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toHaveCount(0);
    await expect(page.getByText(/Naming result not confirmed/)).toHaveCount(0);
    refreshFailure = null;
    await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    await expect(page.getByLabel('Current client', { exact: true })).toContainText(`Confirmed ${failure} label`);
  }
});

test('a held profile save and concurrent refresh preserve newer draft and original submitted intent', async ({ page, context }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  const code = await registerPortable(page, 'Initial held label');
  await associatePortable(page);
  const sibling = await context.newPage();
  let hold: Awaited<ReturnType<typeof holdNamingReply>> | undefined;
  try {
    await sibling.goto('/');
    await sibling.getByRole('button', { name: 'Client setup', exact: true }).click();
    await expect(sibling.getByLabel('Client friendly label', { exact: true })).toHaveValue('Initial held label');
    const submitted = page.waitForRequest(request => /\/client-naming\/profiles\/[^/]+\/update$/.test(request.url()));
    hold = await holdNamingReply(page, '**/client-naming/profiles/*/update');
    await page.getByLabel('Client friendly label', { exact: true }).fill('Intent submitted before newer draft');
    await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
    await hold.committed;
    const original = (await submitted).postDataJSON();
    expect(original.friendlyLabel).toBe('Intent submitted before newer draft');
    expect(Object.keys(original).sort()).toEqual(['expectedRevision', 'friendlyLabel', 'operationId']);
    await page.getByLabel('Client friendly label', { exact: true }).fill('Newer draft while reply held');
    await sibling.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    await expect(sibling.getByLabel('Client friendly label', { exact: true })).toHaveValue(original.friendlyLabel);
    await sibling.getByLabel('Client friendly label', { exact: true }).fill('Later confirmed remote label');
    await sibling.getByRole('button', { name: 'Save client profile', exact: true }).click();
    await expect(page.getByLabel('Current client', { exact: true })).toContainText('Later confirmed remote label');
    await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Newer draft while reply held');
    hold.release();
    await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Newer draft while reply held');
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(code);
    await expect(page.getByLabel('Current client', { exact: true })).toContainText('Later confirmed remote label');
    const workspace = 'demo-workspace';
    const receipt = await (await page.request.get(`/api/v1/platform/workspaces/${workspace}/client-naming/operations/${original.operationId}`)).json();
    expect(receipt.value.friendlyLabel).toBe(original.friendlyLabel);
    expect(receipt.value.code).toBe(code);
  } finally { hold?.release(); await sibling.close(); }
});

test('a lost profile save reply recovers its original label without overwriting a newer draft', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  const code = await registerPortable(page, 'Before lost label save');
  await associatePortable(page);
  const submitted: unknown[] = [];
  page.on('request', request => { if (/\/client-naming\/profiles\/[^/]+\/update$/.test(request.url())) submitted.push(request.postDataJSON()); });
  await page.route('**/client-naming/profiles/*/update', async route => {
    expect((await route.fetch()).ok()).toBeTruthy();
    await route.abort('failed');
  }, { times: 1 });
  await page.getByLabel('Client friendly label', { exact: true }).fill('Original lost save intent');
  await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toBeVisible();
  await page.getByLabel('Client friendly label', { exact: true }).fill('Newer draft after lost reply');
  let refreshUnavailable = true;
  await page.route('**/client-naming', route => refreshUnavailable ? route.fulfill({ status: 503, json: { error: { code: 'REFRESH_UNAVAILABLE', message: 'Registry refresh temporarily unavailable.' } } }) : route.continue());
  await page.getByRole('button', { name: 'Recover original naming request', exact: true }).click();
  await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Newer draft after lost reply');
  await expect(page.getByRole('alert')).toContainText('confirmed');
  await expect(page.getByRole('alert')).toContainText('Refresh client context');
  refreshUnavailable = false;
  await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
  await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Newer draft after lost reply');
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Original lost save intent');
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(code);
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toMatchObject({ friendlyLabel: 'Original lost save intent', expectedRevision: 1 });
  const original = submitted[0] as { operationId: string };
  const receipt = await (await page.request.get(`/api/v1/platform/workspaces/demo-workspace/client-naming/operations/${original.operationId}`)).json();
  expect(receipt.value.friendlyLabel).toBe('Original lost save intent');
  expect(receipt.value.revision).toBe(2);
});

async function namingWorkspace(page: Page, mode = 'training') {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Staff lab', exact: true }).click();
  await page.getByLabel('Staff password').fill(password);
  await page.getByRole('button', { name: 'Sign in to staff lab', exact: true }).click();
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await workspaceTask(page, 'Setup');
  await page.getByLabel('New tenant name').fill('Naming browser airline');
  await page.getByRole('button', { name: 'Create tenant', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Tenant', exact: true })).not.toHaveValue('demo-tenant');
  await page.getByLabel('New workspace name').fill('Naming station desk');
  await page.getByRole('combobox', { name: 'Operating mode', exact: true }).selectOption(mode);
  await page.getByLabel('Workspace stations').fill('JFK,BOS');
  await page.getByRole('button', { name: 'Create workspace', exact: true }).click();
  await expect(page.locator('.context-detail strong')).toHaveText('Naming station desk');
  await workspaceTask(page, 'Access');
  await page.getByRole('button', { name: 'Save workspace grant', exact: true }).click();
  await expect(page.getByText('Workspace grant saved.', { exact: true })).toBeVisible();
  await workspaceTask(page, 'Client names');
  await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
}

test('a tenant admin observing the selected run has no naming mutation controls', async ({ page }) => {
  await namingWorkspace(page, 'demo');
  await workspaceTask(page, 'Access');
  await page.getByLabel('Workspace grant role').selectOption('facilitator');
  await page.getByRole('button', { name: 'Save workspace grant', exact: true }).click();
  await expect(page.getByText('Workspace grant saved.', { exact: true })).toBeVisible();
  await workspaceTask(page, 'Client names');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await workspaceTask(page, 'Overview');
  await page.getByRole('button', { name: 'Start workspace simulation', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  const runId = await page.evaluate(() => localStorage.getItem('airline-run'));
  const session = await (await page.request.get('/api/v1/session')).json();
  const invitation = await page.request.post(`/api/v1/runs/${runId}/invitations`, { data: { role: 'observer' }, headers: { 'X-CSRF-Token': session.csrfToken, Origin: session.expectedOrigin } });
  expect(invitation.ok(), await invitation.text()).toBeTruthy();
  const redeemed = await page.request.post('/api/v1/invitations/redeem', { data: { token: (await invitation.json()).token }, headers: { 'X-CSRF-Token': session.csrfToken, Origin: session.expectedOrigin } });
  expect(redeemed.ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByText('Observer · read only', { exact: true })).toBeVisible();
  const workspaceId = await page.evaluate(() => localStorage.getItem('airline-workspace-v1'));
  const registry = await (await page.request.get(`/api/v1/platform/workspaces/${workspaceId}/client-naming`)).json();
  expect(registry.canAdmin).toBeTruthy();
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  for (const name of ['Register portable profile', 'Register fixed profile', 'Register service position', 'Associate profile', 'Save client profile', 'Forget this browser association']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: /^Retire position / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retire client profile', exact: true })).toHaveCount(0);
});

test('tenant admin maps fixed positions, reassigns a profile and moves a NOMAD across authorized stations', async ({ page }) => {
  await namingWorkspace(page, 'demo');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Service positions' })).toContainText('JFKT04B12XXP01');
  await page.getByLabel('Fixed profile label', { exact: true }).fill('JFK podium');
  await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
  await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Client work station', exact: true })).toHaveValue('JFK');
  await expect(page.getByRole('combobox', { name: 'Client work station', exact: true })).toBeDisabled();
  const fixedProfileId = await page.getByRole('combobox', { name: 'Client profile', exact: true }).inputValue();
  await workspaceTask(page, 'Overview');
  await page.getByRole('button', { name: 'Start workspace simulation', exact: true }).click();
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText('JFKT04B12XXP01');
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Terminal 4 · Gate B12');
  await openPnr(page, 'LAB100');
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText('JFKT04B12XXP01');
  await openGate(page);
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText('JFKT04B12XXP01');
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  await page.getByLabel('New gate').fill('B14');
  await page.getByRole('button', { name: 'Change gate and delay', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).state.flights[0].gate).toBe('B14');
  await page.getByRole('button', { name: 'Close run controls', exact: true }).click();
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText('JFKT04B12XXP01');
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Current work: JFK · Gate B14');
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Terminal 4 · Gate B12');
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await workspaceTask(page, 'Client names');
  await page.getByLabel('Location label', { exact: true }).fill('B12X');
  await page.getByRole('button', { name: 'Suggest location alias', exact: true }).click();
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('alias');
  await page.getByLabel('Location label', { exact: true }).fill('101A');
  await page.getByLabel('Location alias', { exact: true }).fill('101AX');
  await page.getByLabel('Position number').fill('99');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Reassign service position', exact: true }).selectOption({ label: 'JFKT04101AXP99 · 101A' });
  await page.getByLabel('Client friendly label', { exact: true }).fill('Reassigned podium');
  await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
  await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText('JFKT04101AXP99');
  await expect(page.getByRole('combobox', { name: 'Client profile', exact: true })).toHaveValue(fixedProfileId);
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  await page.getByLabel('Portable profile label').fill('Roving agent');
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  const selected = await page.getByRole('combobox', { name: 'Client profile', exact: true }).inputValue();
  const code = (await page.getByRole('combobox', { name: 'Client profile', exact: true }).locator('option:checked').innerText()).split(' · ')[0];
  await page.getByRole('combobox', { name: 'Client work station', exact: true }).selectOption('BOS');
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  await expect(page.getByText(`${code} · BOS`, { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await workspaceTask(page, 'Client names');
  await expect(page.getByRole('combobox', { name: 'Client profile', exact: true })).toHaveValue(selected);
  await expect(page.getByRole('combobox', { name: 'Client work station', exact: true })).toHaveValue('BOS');
  await expect(page.getByText(`${code} · BOS`, { exact: true })).toBeVisible();
});

test('the first forget after fixed reassignment uses the current association revision without re-associating', async ({ page }) => {
  await namingWorkspace(page, 'demo');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByLabel('Fixed profile label', { exact: true }).fill('Reassigned fixed client');
  await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
  await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
  await associatePortable(page);
  await expect(page.getByText('JFKT04B12XXP01 · JFK', { exact: true })).toBeVisible();
  await page.getByLabel('Position number').fill('2');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Reassign service position', exact: true }).selectOption({ label: 'JFKT04B12XXP02 · B12' });
  await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
  await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
  await expect(page.getByText('JFKT04B12XXP02 · JFK', { exact: true })).toBeVisible();
  const forgets: unknown[] = [];
  page.on('request', request => { if (request.url().endsWith('/client-naming/associations/forget')) forgets.push(request.postDataJSON()); });
  const firstForget = page.waitForResponse(response => response.url().endsWith('/client-naming/associations/forget') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Forget this browser association', exact: true }).click();
  const result = await firstForget;
  expect(result.status(), await result.text()).toBe(201);
  expect(result.request().postDataJSON().expectedRevision).toBe(2);
  await expect(page.getByText('Browser association forgotten.', { exact: true })).toBeVisible();
  await expect(page.getByText('Unregistered client', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Forget this browser association', exact: true })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText('JFKT04B12XXP02');
  const workspaceId = await page.evaluate(() => localStorage.getItem('airline-workspace-v1'));
  expect((await (await page.request.get(`/api/v1/platform/workspaces/${workspaceId}/client-naming/browser-reference`)).json()).associationId).toBeNull();
  expect(forgets).toHaveLength(1);
});

test('a held fixed-profile receipt cannot reintroduce records omitted by newer same-workspace access', async ({ page, context, request }) => {
  await namingWorkspace(page, 'demo');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByLabel('Fixed profile label', { exact: true }).fill('Original JFK fixed intent');
  const hold = await holdNamingReply(page, '**/client-naming/profiles');
  const sibling = await context.newPage();
  try {
    await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
    await hold.committed;
    await sibling.goto('/');
    await sibling.getByRole('tab', { name: 'Staff lab', exact: true }).click();
    await sibling.getByRole('button', { name: 'Workspaces', exact: true }).click();
    await workspaceTask(sibling, 'Access');
    const currentSession = await (await page.request.get('/api/v1/session')).json();
    const otherSession = await (await request.get('/api/v1/session')).json();
    const otherStaff = await request.post('/api/v1/session/staff', { data: { password }, headers: { Origin: otherSession.expectedOrigin, 'X-CSRF-Token': otherSession.csrfToken } });
    expect(otherStaff.ok()).toBeTruthy();
    await sibling.getByLabel('Actor identifier', { exact: true }).fill((await otherStaff.json()).actorId);
    await sibling.getByLabel('Tenant membership role').selectOption('tenant-admin');
    await sibling.getByRole('button', { name: 'Save tenant membership', exact: true }).click();
    await expect(sibling.getByText('Tenant membership saved.', { exact: true })).toBeVisible();
    await sibling.getByLabel('Actor identifier', { exact: true }).fill(currentSession.actorId);
    await sibling.getByLabel('Grant stations').fill('BOS');
    await sibling.getByRole('button', { name: 'Save workspace grant', exact: true }).click();
    await expect(sibling.getByText('Workspace grant saved.', { exact: true })).toBeVisible();
    await sibling.getByLabel('Tenant membership role').selectOption('member');
    const removal = sibling.waitForResponse(response => /\/memberships$/.test(response.url()) && response.request().method() === 'POST');
    await sibling.getByRole('button', { name: 'Save tenant membership', exact: true }).click();
    expect((await removal).ok()).toBeTruthy();
    await page.getByRole('button', { name: 'Refresh context', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Register fixed profile', exact: true })).toHaveCount(0);
    const workspaceId = await page.evaluate(() => localStorage.getItem('airline-workspace-v1'));
    const permitted = await (await page.request.get(`/api/v1/platform/workspaces/${workspaceId}/client-naming`)).json();
    expect(permitted.canAdmin).toBe(false); expect(permitted.profiles).toEqual([]); expect(permitted.positions).toEqual([]);
    hold.release();
    await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).not.toContainText('JFKT04B12XXP01');
    await expect(page.getByRole('combobox', { name: 'Client profile', exact: true }).locator('option').filter({ hasText: 'JFKT04B12XXP01' })).toHaveCount(0);
  } finally { hold.release(); await sibling.close(); }
});

test('a membership-only downgrade refreshes naming administration while a held fixed-profile reply retains readable records and operating grants', async ({ page }) => {
  await namingWorkspace(page, 'demo');
  const workspaceId = await page.evaluate(() => localStorage.getItem('airline-workspace-v1'));
  const before = await (await page.request.get('/api/v1/platform/context')).json();
  const workspace = before.workspaces.find((item: { id: string }) => item.id === workspaceId);
  const operatingGrant = ({ role, airlines, stations, capabilities }: { role: string; airlines: string[]; stations: string[]; capabilities: string[] }) => ({ role, airlines, stations, capabilities });
  expect(workspace.role).toBe('facilitator'); expect(workspace.stations).toEqual(['JFK', 'BOS']);
  expect(before.tenants.find((tenant: { id: string }) => tenant.id === workspace.tenantId).role).toBe('tenant-admin');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByLabel('Fixed profile label', { exact: true }).fill('Readable JFK fixed intent');
  const hold = await holdNamingReply(page, '**/client-naming/profiles');
  let refreshUnavailable = false;
  try {
    await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
    await hold.committed;
    const session = await (await page.request.get('/api/v1/session')).json();
    const downgrade = await page.request.post(`/api/v1/platform/tenants/${workspace.tenantId}/memberships`, {
      data: { actorId: session.actorId, role: 'member' }, headers: { Origin: session.expectedOrigin, 'X-CSRF-Token': session.csrfToken },
    });
    expect(downgrade.ok(), await downgrade.text()).toBeTruthy();
    const after = await (await page.request.get('/api/v1/platform/context')).json();
    expect(after.tenants.find((tenant: { id: string }) => tenant.id === workspace.tenantId).role).toBe('member');
    expect(operatingGrant(after.workspaces.find((item: { id: string }) => item.id === workspaceId))).toEqual(operatingGrant(workspace));
    const permitted = await (await page.request.get(`/api/v1/platform/workspaces/${workspaceId}/client-naming`)).json();
    expect(permitted.canAdmin).toBe(false); expect(permitted.canRegister).toBe(true);
    expect(permitted.positions).toHaveLength(1); expect(permitted.profiles).toHaveLength(1);
    expect(permitted.profiles[0]).toMatchObject({ code: 'JFKT04B12XXP01', friendlyLabel: 'Readable JFK fixed intent' });
    await page.getByRole('button', { name: 'Refresh context', exact: true }).click();
    await expect(page.getByText('Authorized context refreshed.', { exact: true })).toBeVisible();
    for (const name of ['Register fixed profile', 'Register service position', 'Save client profile', 'Retire selected profile']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('button', { name: /^Retire position / })).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText('JFKT04B12XXP01');
    await page.route('**/client-naming', route => refreshUnavailable ? route.fulfill({ status: 503, json: { error: { code: 'REFRESH_UNAVAILABLE', message: 'Post-receipt refresh temporarily unavailable.' } } }) : route.continue());
    refreshUnavailable = true;
    hold.release();
    await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Change confirmed. Refresh client context');
    await expect(page.getByRole('button', { name: 'Register fixed profile', exact: true })).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText('Readable JFK fixed intent');
    refreshUnavailable = false;
    await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
    await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
    await workspaceTask(page, 'Overview');
    await page.getByRole('button', { name: 'Start workspace simulation', exact: true }).click();
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText('JFKT04B12XXP01');
    await page.getByRole('button', { name: 'Client setup', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Register portable profile', exact: true })).toBeVisible();
    for (const name of ['Register fixed profile', 'Register service position', 'Save client profile', 'Retire selected profile']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
  } finally { hold.release(); }
});

test('a failed first naming refresh after membership downgrade removes old administration controls and preserves held intent and newer draft', async ({ page, request }) => {
  await namingWorkspace(page, 'demo');
  const workspaceId = await page.evaluate(() => localStorage.getItem('airline-workspace-v1'));
  const before = await (await page.request.get('/api/v1/platform/context')).json();
  const workspace = before.workspaces.find((item: { id: string }) => item.id === workspaceId);
  const grant = ({ role, airlines, stations, capabilities }: { role: string; airlines: string[]; stations: string[]; capabilities: string[] }) => ({ role, airlines, stations, capabilities });
  const session = await (await page.request.get('/api/v1/session')).json();
  const otherSession = await (await request.get('/api/v1/session')).json();
  const otherStaff = await request.post('/api/v1/session/staff', { data: { password }, headers: { Origin: otherSession.expectedOrigin, 'X-CSRF-Token': otherSession.csrfToken } });
  expect(otherStaff.ok()).toBeTruthy();
  const otherActor = await otherStaff.json();
  const backupAdmin = await page.request.post(`/api/v1/platform/tenants/${workspace.tenantId}/memberships`, { data: { actorId: otherActor.actorId, role: 'tenant-admin' }, headers: { Origin: session.expectedOrigin, 'X-CSRF-Token': session.csrfToken } });
  expect(backupAdmin.ok()).toBeTruthy();
  const changeMembership = (role: string) => request.post(`/api/v1/platform/tenants/${workspace.tenantId}/memberships`, { data: { actorId: session.actorId, role }, headers: { Origin: otherActor.expectedOrigin, 'X-CSRF-Token': otherActor.csrfToken } });
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByLabel('Fixed profile label', { exact: true }).fill('Readable original fixed profile');
  await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
  await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
  await associatePortable(page);
  const hold = await holdNamingReply(page, '**/client-naming/profiles/*/update');
  let refreshUnavailable = true;
  try {
    await page.getByLabel('Client friendly label', { exact: true }).fill('Submitted fixed save');
    await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
    await hold.committed;
    await page.getByLabel('Client friendly label', { exact: true }).fill('Newer unsaved fixed draft');
    expect((await changeMembership('member')).ok()).toBeTruthy();
    const after = await (await page.request.get('/api/v1/platform/context')).json();
    expect(after.tenants.find((tenant: { id: string }) => tenant.id === workspace.tenantId).role).toBe('member');
    expect(grant(after.workspaces.find((item: { id: string }) => item.id === workspaceId))).toEqual(grant(workspace));
    await page.route('**/client-naming', route => refreshUnavailable ? route.fulfill({ status: 503, json: { error: { code: 'REFRESH_UNAVAILABLE', message: 'First naming refresh unavailable.' } } }) : route.continue());
    await page.getByRole('button', { name: 'Refresh context', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('First naming refresh unavailable.');
    for (const name of ['Register fixed profile', 'Register service position', 'Save client profile', 'Retire selected profile']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('button', { name: /^Retire position / })).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toBeVisible();
    hold.release();
    await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Change confirmed. Refresh client context');
    await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Register fixed profile', exact: true })).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toHaveCount(0);
    refreshUnavailable = false;
    await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText('Submitted fixed save');
    expect((await changeMembership('tenant-admin')).ok()).toBeTruthy();
    await page.getByRole('button', { name: 'Refresh context', exact: true }).click();
    await expect(page.getByLabel('Client friendly label', { exact: true })).toHaveValue('Newer unsaved fixed draft');
  } finally { hold.release(); }
});

test('station-only narrowing and a failed first naming read hide the former read view despite older read and original replies', async ({ page, request, context }) => {
  await namingWorkspace(page, 'demo');
  const workspaceId = await page.evaluate(() => localStorage.getItem('airline-workspace-v1'));
  const platform = await (await page.request.get('/api/v1/platform/context')).json();
  const workspace = platform.workspaces.find((item: { id: string }) => item.id === workspaceId);
  const session = await (await page.request.get('/api/v1/session')).json();
  const otherSession = await (await request.get('/api/v1/session')).json();
  const otherStaff = await request.post('/api/v1/session/staff', { data: { password }, headers: { Origin: otherSession.expectedOrigin, 'X-CSRF-Token': otherSession.csrfToken } });
  expect(otherStaff.ok()).toBeTruthy();
  const other = await otherStaff.json();
  expect((await page.request.post(`/api/v1/platform/tenants/${workspace.tenantId}/memberships`, { data: { actorId: other.actorId, role: 'tenant-admin' }, headers: { Origin: session.expectedOrigin, 'X-CSRF-Token': session.csrfToken } })).ok()).toBeTruthy();
  const adminHeaders = { Origin: other.expectedOrigin, 'X-CSRF-Token': other.csrfToken };
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByLabel('Fixed profile label', { exact: true }).fill('JFK restricted fixed label');
  await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
  await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
  await associatePortable(page);
  const original = await holdNamingReply(page, '**/client-naming/profiles/*/update');
  let releaseOlderRead!: () => void, olderStarted!: () => void, olderDelivered!: () => void;
  const olderReadReleased = new Promise<void>(resolve => { releaseOlderRead = resolve; });
  const olderReadStarted = new Promise<void>(resolve => { olderStarted = resolve; });
  const olderReadDelivered = new Promise<void>(resolve => { olderDelivered = resolve; });
  let outage = false;
  const sibling = await context.newPage();
  try {
    await page.getByLabel('Client friendly label', { exact: true }).fill('Original admitted JFK label');
    await page.getByRole('button', { name: 'Save client profile', exact: true }).click();
    await original.committed;
    await page.getByLabel('Client friendly label', { exact: true }).fill('Private newer JFK draft');
    expect((await request.post(`/api/v1/platform/tenants/${workspace.tenantId}/memberships`, { data: { actorId: session.actorId, role: 'member' }, headers: adminHeaders })).ok()).toBeTruthy();
    await page.getByRole('button', { name: 'Refresh context', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText('Original admitted JFK label');
    await expect(page.getByText('JFKT04B12XXP01 · JFK', { exact: true })).toBeVisible();
    const before = await (await page.request.get('/api/v1/platform/context')).json();
    await sibling.goto('/');
    await sibling.getByRole('tab', { name: 'Staff lab', exact: true }).click();
    await sibling.getByRole('button', { name: 'Workspaces', exact: true }).click();
    await workspaceTask(sibling, 'Client names');
    await page.route('**/client-naming', async route => {
      if (!outage) { const response = await route.fetch(); olderStarted(); await olderReadReleased; await route.fulfill({ response }); olderDelivered(); }
      else await route.fulfill({ status: 503, json: { error: { code: 'REFRESH_UNAVAILABLE', message: 'First narrowed naming read unavailable.' } } });
    });
    await associatePortable(sibling);
    await olderReadStarted;
    outage = true;
    expect((await request.post(`/api/v1/platform/workspaces/${workspaceId}/grants`, { data: { actorId: session.actorId, role: 'facilitator', airlines: workspace.airlines, stations: ['BOS'], capabilities: workspace.capabilities }, headers: adminHeaders })).ok()).toBeTruthy();
    const after = await (await page.request.get('/api/v1/platform/context')).json();
    expect(after.tenants).toEqual(before.tenants);
    const previousGrant = before.workspaces.find((item: { id: string }) => item.id === workspaceId);
    const currentGrant = after.workspaces.find((item: { id: string }) => item.id === workspaceId);
    expect(currentGrant).toMatchObject({ role: previousGrant.role, airlines: previousGrant.airlines, capabilities: previousGrant.capabilities, stations: ['BOS'] });
    const permitted = await (await page.request.get(`/api/v1/platform/workspaces/${workspaceId}/client-naming`)).json();
    for (const field of ['profiles', 'positions', 'terminals', 'locations']) expect(permitted[field]).toEqual([]);
    await page.getByRole('button', { name: 'Refresh context', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('First narrowed naming read unavailable.');
    const setup = page.getByLabel('Client setup', { exact: true });
    const hiddenFormerRead = async () => {
      await expect(setup.getByRole('table', { name: 'Permitted client profiles' })).toHaveCount(0);
      await expect(setup.getByRole('table', { name: 'Service positions' })).toHaveCount(0);
      await expect(setup.getByRole('combobox', { name: 'Client profile', exact: true })).toHaveCount(0);
      for (const text of ['JFKT04B12XXP01', 'JFK restricted fixed label', 'Original admitted JFK label', 'Private newer JFK draft', 'JFK']) await expect(setup).not.toContainText(text);
    };
    await hiddenFormerRead();
    await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toBeVisible();
    releaseOlderRead(); await olderReadDelivered;
    await hiddenFormerRead();
    original.release();
    await expect(page.getByText('Client profile saved.', { exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Change confirmed. Refresh client context');
    await hiddenFormerRead();
    outage = false;
    await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Permitted client profiles' }).locator('tbody tr')).toHaveCount(0);
    await expect(setup).not.toContainText('JFKT04B12XXP01');
    await expect(setup).not.toContainText('Original admitted JFK label');
  } finally { releaseOlderRead(); original.release(); await sibling.close(); }
});

test('named portable and fixed Gate contexts retain critical controls and feedback at every target viewport', async ({ page }, info) => {
  await namingWorkspace(page, 'demo');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  await page.getByLabel('Fixed profile label', { exact: true }).fill('JFK podium');
  await page.getByRole('button', { name: 'Register fixed profile', exact: true }).click();
  await expect(page.getByText('Fixed profile registered.', { exact: true })).toBeVisible();
  const fixedId = await page.getByRole('combobox', { name: 'Client profile', exact: true }).inputValue();
  const portableCode = await registerPortable(page, 'Roaming desk');
  await associatePortable(page);
  await workspaceTask(page, 'Overview');
  await page.getByRole('button', { name: 'Start workspace simulation', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await control(page, 'boarding-open'); await openGate(page); await ready(page);
  const token = (await snapshot(page)).state.boardingDocuments.find(document => document.passengerLegId === 'pax-005-leg-102')!.token;
  await scan(page, token); await scan(page, token);
  for (const kind of ['portable', 'fixed']) {
    if (kind === 'fixed') {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole('button', { name: 'Client setup', exact: true }).click();
      await page.getByRole('combobox', { name: 'Client profile', exact: true }).selectOption(fixedId);
      await associatePortable(page);
      await page.getByRole('button', { name: 'Close client setup', exact: true }).click();
    }
    const code = kind === 'portable' ? portableCode : 'JFKT04B12XXP01';
    for (const [width, height] of [[1280, 800], [1024, 800], [390, 844], [320, 700]]) {
      await page.setViewportSize({ width: width!, height: height! });
      await page.evaluate(() => window.scrollTo(0, 0));
      const client = page.getByLabel('Current client', { exact: true });
      await expect(client.locator('code')).toHaveText(code);
      await expect(client.locator('code')).toBeInViewport();
      await expect(client).toContainText(kind === 'portable' ? 'Assigned station: JFK' : 'Assigned position: JFK · Terminal 4 · Gate B12');
      await expect(client).toContainText('Current work: JFK · Gate B12');
      if (width! <= 780) {
        await expect(page.getByText('SIM', { exact: true })).toBeVisible();
        await expect(page.getByLabel('Flight details · Simulation · Paused · 4×', { exact: true })).toBeVisible();
      }
      const boxes = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth,
        inputBottom: document.querySelector('#boarding-scanner')!.getBoundingClientRect().bottom,
        stopBottom: [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Stop boarding')!.getBoundingClientRect().bottom,
        resultBottom: document.querySelector('.scan-result')!.getBoundingClientRect().bottom,
        limit: innerHeight - (innerWidth <= 780 ? 60 : 0) }));
      expect(boxes.overflow).toBe(false);
      expect(boxes.inputBottom).toBeLessThanOrEqual(boxes.limit);
      expect(boxes.stopBottom).toBeLessThanOrEqual(boxes.limit);
      expect(boxes.resultBottom).toBeLessThanOrEqual(boxes.limit);
      await page.getByRole('button', { name: 'Focus scanner', exact: true }).click();
      await expect(page.getByRole('textbox', { name: 'Scan virtual boarding token' })).toBeFocused();
      await page.screenshot({ path: info.outputPath(`named-${kind}-gate-${width}.png`), fullPage: true });
    }
  }
});

test('a lost registration reply recovers one durable profile after reload', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await page.getByLabel('Portable profile label').fill('Recovered portable');
  await page.route('**/client-naming/profiles', async route => {
    const committed = await route.fetch();
    expect(committed.ok()).toBeTruthy();
    await route.abort('failed');
  }, { times: 1 });
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toBeVisible();
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Unregistered client');
  await page.reload();
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await page.getByRole('button', { name: 'Recover original naming request', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Permitted client profiles' }).locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Recovered portable');
});

test('mobile keyboard setup works and an observer cannot allocate a name', async ({ page, browser }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, true);
  await page.getByRole('button', { name: 'Client setup', exact: true }).focus();
  await page.keyboard.press('Enter');
  const label = page.getByLabel('Portable profile label');
  await label.focus();
  await page.keyboard.type('Mobile keyboard agent');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Register portable profile', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath('mobile-client-setup.png'), fullPage: true });
  await page.getByRole('button', { name: 'Close client setup', exact: true }).click();
  const observer = await invite(page, browser, 'observer');
  try {
    await observer.page.getByRole('button', { name: 'Client setup', exact: true }).click();
    await expect(observer.page.getByRole('button', { name: 'Register portable profile', exact: true })).toHaveCount(0);
    await expect(observer.page.getByRole('button', { name: 'Associate profile', exact: true })).toHaveCount(0);
    await expect(observer.page.getByLabel('Current client', { exact: true })).toContainText('Unregistered client');
  } finally { await observer.context.close(); }
});

test('reset retains the client name and signout retains only a harmless reference', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  const name = await page.getByLabel('Current client', { exact: true }).locator('code').innerText();
  const reference = await page.evaluate(() => localStorage.getItem('airline-client-association-v1:demo-workspace'));
  const oldRun = (await snapshot(page)).runId;
  await page.getByRole('button', { name: 'Close client setup', exact: true }).click();
  await page.getByRole('button', { name: 'Run controls', exact: true }).click();
  await page.getByRole('button', { name: 'Reset this demo', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm reset', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).runId).not.toBe(oldRun);
  await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(name);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start private demo', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('airline-client-association-v1:demo-workspace'))).toBe(reference);
  await start(page);
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Client association unavailable');
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  const forget = page.waitForResponse(response => response.url().endsWith('/client-naming/associations/forget') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Forget this browser association', exact: true }).click();
  const forgotten = await forget;
  expect(forgotten.status(), await forgotten.text()).toBe(201);
  expect(forgotten.request().postDataJSON()).not.toHaveProperty('expectedRevision');
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Unregistered client');
});

test('an explicit forget detaches only this browser and leaves the profile reserved', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await page.getByLabel('Portable profile label').fill('Reserved after forget');
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
  const name = await page.getByLabel('Current client', { exact: true }).locator('code').innerText();
  await page.getByRole('button', { name: 'Forget this browser association', exact: true }).click();
  await expect(page.getByText('Browser association forgotten.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Unregistered client');
  await expect(page.getByRole('table', { name: 'Permitted client profiles' })).toContainText(name);
  await page.reload();
  await expect(page.getByLabel('Current client', { exact: true })).toContainText('Unregistered client');
  await openPnr(page, 'LAB100');
  await expect(page.getByRole('heading', { name: 'Lobby', exact: true })).toBeVisible();
});

async function registerPortable(page: Page, label: string) {
  await page.getByLabel('Portable profile label').fill(label);
  await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
  await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
  return (await page.getByRole('combobox', { name: 'Client profile', exact: true }).locator('option:checked').innerText()).split(' · ')[0];
}

async function associatePortable(page: Page) {
  await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
  await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
}

async function holdNamingReply(page: Page, routeUrl: string) {
  let release!: () => void, reached!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const committed = new Promise<void>(resolve => { reached = resolve; });
  await page.route(routeUrl, async route => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    reached();
    await released;
    await route.fulfill({ response });
  }, { times: 1 });
  return { committed, release };
}

test('held association and forget replies cannot replace newer setup from another tab', async ({ page, context }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await registerPortable(page, 'Initial binding');
  await associatePortable(page);
  const sibling = await context.newPage();
  let oldAssociation: Awaited<ReturnType<typeof holdNamingReply>> | undefined;
  let oldForget: Awaited<ReturnType<typeof holdNamingReply>> | undefined;
  let releaseRefresh: (() => void) | undefined;
  let nextRegistration: Awaited<ReturnType<typeof holdNamingReply>> | undefined;
  try {
    await sibling.goto('/');
    await sibling.getByRole('button', { name: 'Client setup', exact: true }).click();
    await registerPortable(page, 'Held association');
    oldAssociation = await holdNamingReply(page, '**/client-naming/associations');
    await page.getByRole('button', { name: 'Associate profile', exact: true }).click();
    await oldAssociation.committed;
    await sibling.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    const newerCode = await registerPortable(sibling, 'Newer association');
    await associatePortable(sibling);
    let holdRefresh = true;
    const refreshReleased = new Promise<void>(resolve => { releaseRefresh = () => { holdRefresh = false; resolve(); }; });
    let firstRefresh!: () => void;
    const refreshPending = new Promise<void>(resolve => { firstRefresh = resolve; });
    await page.route('**/client-naming', async route => { if (holdRefresh) { firstRefresh(); await refreshReleased; await route.fulfill({ status: 503, json: { error: { code: 'REFRESH_UNAVAILABLE', message: 'Older refresh delayed until next intent.' } } }); } else await route.continue(); });
    oldAssociation.release();
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(newerCode);
    await refreshPending;
    await expect(page.getByText('Client profile associated.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Associate profile', exact: true })).toBeEnabled();
    nextRegistration = await holdNamingReply(page, '**/client-naming/profiles');
    await page.getByLabel('Portable profile label').fill('New intent during older refresh');
    await page.getByRole('button', { name: 'Register portable profile', exact: true }).click();
    await nextRegistration.committed;
    releaseRefresh?.();
    await expect(page.getByText('An original naming request needs resolution.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toBeDisabled();
    await expect(page.getByText('Client profile associated.', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    nextRegistration.release();
    await expect(page.getByText('Portable profile registered.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recover original naming request', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Associate profile', exact: true })).toBeEnabled();
    oldForget = await holdNamingReply(page, '**/client-naming/associations/forget');
    await page.getByRole('button', { name: 'Forget this browser association', exact: true }).click();
    await oldForget.committed;
    await sibling.getByRole('button', { name: 'Refresh client context', exact: true }).click();
    await expect(sibling.getByLabel('Current client', { exact: true })).toContainText('Unregistered client');
    const newestCode = await registerPortable(sibling, 'After held forget');
    await associatePortable(sibling);
    oldForget.release();
    await expect(page.getByText('Browser association forgotten.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(newestCode);
    await page.reload();
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(newestCode);
    await expect(sibling.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(newestCode);
  } finally { releaseRefresh?.(); nextRegistration?.release(); oldAssociation?.release(); oldForget?.release(); await sibling.close(); }
});

test('a held fresh command retains its submitted capture and is fenced after another tab replaces the profile', async ({ page, context }) => {
  await start(page);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  await registerPortable(page, 'Original command client');
  await associatePortable(page);
  await page.getByRole('button', { name: 'Close client setup', exact: true }).click();
  await openPnr(page, 'LAB100');
  await page.getByRole('button', { name: 'Maya Rios', exact: true }).click();
  await page.getByRole('tab', { name: 'Seats', exact: true }).click();
  await page.getByRole('button', { name: 'Seat 20A, free', exact: true }).click();
  const original = page.waitForRequest(request => request.url().endsWith('/commands') && request.postDataJSON()?.command === 'assignSeat');
  const hold = await holdNextRequest(page, '**/commands');
  const sibling = await context.newPage();
  try {
    await page.getByRole('button', { name: 'Assign 20A', exact: true }).click();
    await hold.started;
    const submitted = await original;
    const envelope = submitted.postDataJSON();
    const capture = submitted.headers()['x-client-context'];
    expect(capture).toBeTruthy();
    expect(Object.keys(envelope).sort()).toEqual(['command', 'expected', 'operationId', 'payload', 'workstationId']);
    await sibling.goto('/');
    await sibling.getByRole('button', { name: 'Client setup', exact: true }).click();
    const replacementCode = await registerPortable(sibling, 'Replacement command client');
    await associatePortable(sibling);
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(replacementCode);
    const response = page.waitForResponse(reply => reply.url().endsWith('/commands') && reply.request().postDataJSON()?.operationId === envelope.operationId);
    hold.release();
    const refused = await response;
    expect(refused.status()).toBe(409);
    expect((await refused.json()).error.code).toBe('NAMING_CONTEXT_CHANGED');
    expect(refused.request().postDataJSON()).toEqual(envelope);
    expect(refused.request().headers()['x-client-context']).toBe(capture);
    expect((await snapshot(page)).state.passengerLegs.find(row => row.id === 'pax-001-leg-102')?.seat).toBeNull();
    await expect(page.getByRole('alert').filter({ hasText: /client|association|context/i }).first()).toBeVisible();
  } finally { hold.release(); await sibling.close(); }
});

test('an imported-flight request lost before admission resends its original body and capture', async ({ page }) => {
  await namingWorkspace(page);
  await registerPortable(page, 'Training capture');
  await associatePortable(page);
  await workspaceTask(page, 'Sources');
  await page.getByRole('button', { name: 'Create source connection', exact: true }).click();
  await page.getByRole('button', { name: 'Synchronize source', exact: true }).click();
  await page.getByRole('button', { name: 'Activate source', exact: true }).click();
  await workspaceTask(page, 'Overview');
  await page.getByRole('button', { name: 'Import snapshot and start training', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  const provider = `http://127.0.0.1:${process.env.OPS_E2E_PROVIDER_PORT ?? 4372}`;
  const headers = { Authorization: 'Bearer Synthetic-browser-control-only-2026' };
  const inspection = await (await page.request.get(`${provider}/inspection`, { headers })).json();
  const source = inspection.records.find((record: { kind: string }) => record.kind === 'flightLeg');
  const changed = await page.request.post(`${provider}/control`, { headers, data: { record: { ...source, revision: source.revision + 1, data: { ...source.data, gate: 'B16' } } } });
  expect(changed.ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await workspaceTask(page, 'Sources');
  await page.getByRole('button', { name: 'Synchronize source', exact: true }).click();
  await page.getByRole('button', { name: 'Return to current desk', exact: true }).click();
  const submitted: { body: unknown; capture: string | undefined }[] = [];
  page.on('request', request => { if (request.url().endsWith('/imported-flight/apply')) submitted.push({ body: request.postDataJSON(), capture: request.headers()['x-client-context'] }); });
  await page.route('**/imported-flight/apply', route => route.abort('failed'), { times: 1 });
  await page.getByRole('button', { name: 'Apply supported imported flight change', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve original imported-flight request', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Resolve original imported-flight request', exact: true }).click();
  await expect(page.getByText('Imported change confirmed', { exact: true })).toBeVisible();
  expect(submitted).toHaveLength(2);
  expect(submitted[0].capture).toBeTruthy();
  expect(submitted[1]).toEqual(submitted[0]);
  expect((await snapshot(page)).state.flights[0].gate).toBe('B16');
  const after = await (await page.request.get(`${provider}/inspection`, { headers })).json();
  expect(after.effects).toEqual([]);
});

test('fixed setup reuses canonical mappings and distinguishes identical Gate and Lobby labels', async ({ page }) => {
  await namingWorkspace(page, 'demo');
  const workspaceId = await page.getByRole('combobox', { name: 'Workspace', exact: true }).inputValue();
  const registryPath = `/api/v1/platform/workspaces/${workspaceId}/client-naming`;
  const registry = async () => (await page.request.get(registryPath)).json();
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  const first = await registry();
  await page.getByLabel('Position number').fill('2');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  const reused = await registry();
  expect(reused.terminals).toEqual(first.terminals);
  expect(reused.locations).toEqual(first.locations);
  expect(reused.positions.map((position: { code: string }) => position.code)).toEqual(expect.arrayContaining(['JFKT04B12XXP01', 'JFKT04B12XXP02']));
  await page.getByRole('combobox', { name: 'Location kind', exact: true }).selectOption('lobby');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(/alias|location/i);
  await page.getByLabel('Location alias', { exact: true }).fill('LB12X');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  const separate = await registry();
  expect(separate.locations).toHaveLength(2);
  expect(separate.locations.map((location: { label: string }) => location.label)).toEqual(['B12', 'B12']);
  expect(new Set(separate.locations.map((location: { id: string }) => location.id)).size).toBe(2);
  expect(separate.positions.map((position: { code: string }) => position.code)).toContain('JFKT04LB12XP02');
  const upstream = await page.evaluate(async ({ path }) => {
    const session = await (await fetch('/api/v1/session')).json();
    const response = await fetch(`${path}/positions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify({ operationId: crypto.randomUUID(), station: 'JFK', terminalId: 'upstream-terminal-04', terminalLabel: '04', terminalAlias: 'T44', locationId: 'upstream-gate-b12', locationLabel: 'B12', locationKind: 'gate', locationAlias: 'B12XX', position: 1 }) });
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }, { path: registryPath });
  await page.getByRole('button', { name: 'Refresh client context', exact: true }).click();
  await page.getByLabel('Terminal label', { exact: true }).fill('04');
  await page.getByLabel('Terminal alias', { exact: true }).fill('T44');
  await page.getByRole('combobox', { name: 'Location kind', exact: true }).selectOption('gate');
  await page.getByLabel('Location alias', { exact: true }).fill('B12XX');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  const external = (await registry()).positions.find((position: { code: string }) => position.code === 'JFKT44B12XXP02');
  expect(external.terminalId).toBe(upstream.value.terminalId);
  expect(external.locationId).toBe(upstream.value.locationId);
  await page.getByLabel('Terminal label', { exact: true }).fill('N'.repeat(200));
  await page.getByLabel('Terminal alias', { exact: true }).fill('TZZ');
  await page.getByLabel('Location label', { exact: true }).fill('L'.repeat(200));
  await page.getByLabel('Location alias', { exact: true }).fill('L200X');
  await page.getByRole('button', { name: 'Register service position', exact: true }).click();
  await expect(page.getByText('Service position registered.', { exact: true })).toBeVisible();
  const long = (await registry()).positions.find((position: { code: string }) => position.code === 'JFKTZZL200XP02');
  expect(long.terminalLabel).toHaveLength(200);
  expect(long.locationLabel).toHaveLength(200);
  expect(long.terminalId.length).toBeLessThanOrEqual(200);
  expect(long.locationId.length).toBeLessThanOrEqual(200);
});

test('lost simulator reply recovers original attribution after profile replacement and keeps history and export immutable', async ({ page, context }) => {
  await start(page, true);
  await page.getByRole('button', { name: 'Client setup', exact: true }).click();
  const originalCode = await registerPortable(page, 'Original history client');
  await associatePortable(page);
  await page.getByRole('button', { name: 'Close client setup', exact: true }).click();
  await openPnr(page, 'LAB100');
  await page.getByRole('button', { name: 'Maya Rios', exact: true }).click();
  await page.getByRole('tab', { name: 'Seats', exact: true }).click();
  await page.getByRole('button', { name: 'Seat 20A, free', exact: true }).click();
  let loseReply = true;
  await page.route('**/api/v1/runs/*/commands', async route => {
    if (loseReply && route.request().postDataJSON()?.command === 'assignSeat') {
      loseReply = false;
      expect((await route.fetch()).ok()).toBeTruthy();
      await route.abort('failed');
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Assign 20A', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resolve original request', exact: true })).toBeVisible();
  const original = await page.evaluate(() => JSON.parse(Object.entries(sessionStorage).find(([key]) => key.startsWith('airline-pending-v1:') && !key.endsWith(':naming'))![1]));
  const sibling = await context.newPage();
  try {
    await sibling.goto('/');
    await sibling.getByRole('button', { name: 'Client setup', exact: true }).click();
    const replacement = await registerPortable(sibling, 'Current history client');
    await associatePortable(sibling);
    await page.reload();
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(replacement);
    await page.getByRole('button', { name: 'Resolve original request', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resolve original request', exact: true })).toHaveCount(0);
    const current = await snapshot(page);
    expect(current.state.passengerLegs.find(row => row.id === 'pax-001-leg-102')?.seat).toBe('20A');
    expect(current.state.audit.filter(row => row.operationId === original.operationId)).toHaveLength(1);
    const sidecar = await (await page.request.get(`/api/v1/runs/${current.runId}/operations/${original.operationId}/client-attribution`)).json();
    expect(sidecar.clientAttribution.code).toBe(originalCode);
    expect(sidecar.clientAttribution.friendlyLabel).toBe('Original history client');
    const receipt = await (await page.request.get(`/api/v1/runs/${current.runId}/operations/${original.operationId}`)).json();
    expect(receipt).not.toHaveProperty('clientAttribution');
    await openPnr(page, 'LAB100');
    await page.getByRole('tab', { name: 'History', exact: true }).click();
    const history = page.getByRole('row').filter({ hasText: 'assign Seat' });
    await expect(history).toContainText(originalCode);
    await expect(history).toContainText('Original history client');
    await expect(history).not.toContainText('Current history client');
    const exportResponse = await page.request.get(`/api/v1/runs/${current.runId}/export`);
    expect(exportResponse.ok()).toBeTruthy();
    const exported = await exportResponse.json();
    const record = exported.commands.find((command: { input: { operationId: string } }) => command.input.operationId === original.operationId);
    expect(record.input).toEqual(original);
    expect(record.outcome).toEqual(receipt);
    expect(record.clientAttribution).toEqual(sidecar.clientAttribution);
    expect(JSON.stringify(exported)).not.toContain('captureReference');
    expect(JSON.stringify(exported)).not.toContain('browserReferenceId');
    expect(JSON.stringify(exported)).not.toContain('csrfToken');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toHaveCount(0);
    await start(page, true);
    await expect(page.getByLabel('Current client', { exact: true })).toContainText('Client association unavailable');
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveCount(0);
    await page.getByRole('button', { name: 'Client setup', exact: true }).click();
    await page.getByRole('button', { name: 'Forget this browser association', exact: true }).click();
    await expect(page.getByText('Browser association forgotten.', { exact: true })).toBeVisible();
    const newActorCode = await registerPortable(page, 'New actor client');
    expect(newActorCode).not.toBe(replacement);
    await associatePortable(page);
    await expect(page.getByLabel('Current client', { exact: true }).locator('code')).toHaveText(newActorCode);
  } finally { await sibling.close(); }
});
