/** For legacy DOM notices. Closing a notice must not clear application or recovery data. */
export function addMessageDismissButton(node: HTMLElement) {
  node.classList.add("dismissibleNativeMessage");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dismissMessageButton";
  button.setAttribute("aria-label", "Dismiss Message");
  button.textContent = "×";
  button.addEventListener("click", () => node.remove());
  node.appendChild(button);
}
