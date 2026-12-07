const rows = document.querySelector("#rows");
const add = document.querySelector("#add");
const template = document.querySelector("#row-template");
function updateLevelRequirement(row) {
  row.querySelector('[name="level"]').required = Boolean(row.querySelector('[name="skillId"]').value);
}
rows.querySelectorAll(".skill-row").forEach(updateLevelRequirement);
rows.addEventListener("change", event => {
  if (event.target.name === "skillId") updateLevelRequirement(event.target.closest(".skill-row"));
});
function clearSaved() {
  document.querySelector("#saved")?.remove();
}
add.addEventListener("click", () => {
  const row = template.content.firstElementChild.cloneNode(true);
  rows.append(row);
  row.querySelector("select").focus();
  clearSaved();
});
rows.addEventListener("click", event => {
  if (!event.target.closest(".remove")) return;
  event.target.closest(".skill-row").remove();
  add.focus();
  clearSaved();
});
document.querySelector("#profile-form").addEventListener("input", clearSaved);

const fileInput = document.querySelector("#resume-file");
const importStatus = document.querySelector("#import-status");
const importNotice = document.querySelector("#import-notice");
const fileTypes = new Map([
  ["pdf", "application/pdf"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["txt", "text/plain"],
]);

function showImportNotice(message, warning = false) {
  if (!importNotice) return;
  importNotice.textContent = message;
  importNotice.classList.toggle("warning", warning);
  importNotice.hidden = !message;
}

function applyResume(draft) {
  const existing = new Set(Array.from(rows.querySelectorAll('[name="skillId"]'), field => field.value));
  let added = 0;
  for (const skill of draft.skills) {
    if (existing.has(String(skill.id))) continue;
    let field = Array.from(rows.querySelectorAll('[name="skillId"]')).find(select => !select.value);
    if (!field) {
      const row = template.content.firstElementChild.cloneNode(true);
      rows.append(row);
      field = row.querySelector('[name="skillId"]');
    }
    field.value = String(skill.id);
    field.closest(".skill-row").querySelector('[name="level"]').value = "";
    updateLevelRequirement(field.closest(".skill-row"));
    existing.add(field.value);
    added++;
  }
  const changes = [];
  if (added) changes.push(`Added ${added} ${added === 1 ? "skill" : "skills"}.`);
  const isLocal = draft.source === "local";
  const experience = document.querySelector("#experience");
  if (draft.experience && (!experience.value.trim() || window.confirm("Replace your current experience with the new résumé summary?"))) {
    experience.value = draft.experience;
    changes.push(
      isLocal
        ? "AI parsing is currently unavailable, so we extracted as much relevant experience as possible directly from your résumé."
        : "Added an AI-generated work and project summary.",
    );
  }
  if (changes.length) {
    clearSaved();
    const guidance = isLocal
      ? " Please review and edit your skills and experience as needed before continuing."
      : " Review the summary, rate your skills, and continue to your goal.";
    return changes.join(" ") + guidance;
  }
  return "No new details to add. You can edit your profile below.";
}

fileInput?.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const type = fileTypes.get(file.name.split(".").pop().toLowerCase());
  fileInput.value = "";
  if (!type || !file.size || file.size > 5 * 1024 * 1024) {
    importStatus.textContent = "Choose a nonempty PDF, DOCX, or TXT file up to 5 MB.";
    return;
  }
  fileInput.disabled = true;
  const saveButton = document.querySelector(".save");
  saveButton.disabled = true;
  showImportNotice("");
  importStatus.textContent = "Reading your résumé…";
  try {
    const response = await fetch("/profile/import", { method: "POST", headers: { "Content-Type": type }, body: file });
    if (response.status === 413) throw new Error("Choose a file up to 5 MB.");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    importStatus.textContent = "";
    showImportNotice(applyResume(result), result.source === "local");
  } catch (error) {
    importStatus.textContent = error instanceof TypeError || error instanceof SyntaxError
      ? "Import unavailable. Try again or enter your details below."
      : error.message;
  } finally {
    fileInput.disabled = false;
    saveButton.disabled = false;
  }
});

