const suggest = document.querySelector("#suggest");
const goalStatus = document.querySelector("#goal-status");
const choices = document.querySelector("#goal-choices");
suggest.addEventListener("click", async () => {
  suggest.disabled = true;
  choices.replaceChildren();
  goalStatus.textContent = "Finding goals for your profile…";
  try {
    const fields = new FormData(document.querySelector("#profile-form"));
    const response = await fetch("/profile/suggestions", { method: "POST", body: new URLSearchParams(fields) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    goalStatus.textContent = result.source === "ai" ? "AI suggestions" : "AI unavailable. Here are some starter goals.";
    for (const text of result.suggestions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "goal-choice";
      button.textContent = text;
      button.addEventListener("click", () => {
        const goal = document.querySelector("#goal");
        goal.value = text;
        goal.focus();
        document.querySelector("#saved")?.remove();
      });
      choices.append(button);
    }
  } catch (error) {
    goalStatus.textContent = error instanceof TypeError || error instanceof SyntaxError ? "Suggestions unavailable. You can enter your own goal." : error.message;
  } finally {
    suggest.disabled = false;
  }
});
