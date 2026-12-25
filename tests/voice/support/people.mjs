// What a person does in the Dadis window before a call: the account and the groups.
import assert from "node:assert/strict";

export async function screenshot(page, file) {
  const folder = process.env.DADIS_TEST_SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${file}.png` });
}

const submit = "#account-entry button[type=submit]";

// Returns the key that signs in to the new account.
export async function createAccount(page, name) {
  await page.fill("#account-name", name);
  await screenshot(page, "account");
  await page.click(submit);
  const key = await page.textContent("#new-key .account-key");
  assert.match(key, /^DADIS(-[2-9A-Z]{4}){5}$/);
  await screenshot(page, "account-key");
  await page.click("#new-key button[type=submit]");
  await page.waitForSelector("#new-group:enabled");
  return key;
}

export async function signIn(page, key) {
  await page.click("#account-switch");
  await page.fill("#account-key", key.toLowerCase());
  await screenshot(page, "account-sign-in");
  await page.click(submit);
}

export async function signOut(page) {
  await page.click(".server-toggle");
  // The second click confirms.
  for (let i = 0; i < 2; i++)
    await page
      .locator(".account-actions")
      .getByRole("button", { name: "Выйти" })
      .click();
  await page.waitForSelector("#account-entry");
}

export function groupButton(page, name) {
  return page.locator("button.group-link").filter({ hasText: name });
}

export async function createGroup(page, name) {
  await page.click("#new-group");
  await page.fill("#group-name", name);
  await page.click("#group-dialog button[type=submit]");
  await groupButton(page, name).waitFor();
}

export async function join(page, group) {
  await groupButton(page, group).click();
  await page.waitForSelector("#call-panel, #status.error");
  const error = page.locator("#status.error");
  if (await error.count())
    throw new Error("Could not join the group: " + (await error.innerText()));
  assert.equal(await page.textContent("#call-panel #room-title"), group);
}

// The button is in the menu of the group. The dialog asks once more.
export async function deleteGroup(page, group) {
  await page.click(`button[aria-label="Действия с группой «${group}»"]`);
  await page.click(".group-menu .remove-group");
  await page.click("#group-dialog button[type=submit]");
}

export async function leave(page) {
  await page.click("#leave-btn");
  await page.waitForSelector("#call-panel", { state: "detached" });
  await page.waitForFunction(() => !document.querySelector("audio"));
}

// Wait until the sidebar shows exactly these people in the call of a group.
export function seesInCall(page, group, names) {
  return seesPeople(page, `В звонке «${group}»`, names);
}

// The same for the people who have Dadis open but are not in a call.
export function seesInLobby(page, names) {
  return seesPeople(page, "В лобби", names);
}

async function seesPeople(page, label, names) {
  await page.waitForFunction(
    ({ label, names }) => {
      const list = document.querySelector(`ul[aria-label="${label}"]`);
      const people = [...(list?.children ?? [])].map((row) => row.textContent);
      return people.join() === names.join();
    },
    { label, names },
  );
}

export async function openChat(page, group) {
  await page.click(`button[aria-label="Чат группы «${group}»"]`);
  await page.waitForSelector("#chat-text");
}

export async function write(page, text) {
  await page.fill("#chat-text", text);
  await page.press("#chat-text", "Enter");
  await message(page, text).waitFor();
}

// A message that the server has confirmed.
export function message(page, text) {
  return page.locator('.chat-row[data-state="sent"]').filter({ hasText: text });
}
