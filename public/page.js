// Counts views and clicks as anonymous daily totals. No cookies, no identifiers.
const page = document.currentScript.dataset.page;
const send = (block) => navigator.sendBeacon("/hit", JSON.stringify({ page: Number(page), block }));
send(0);
document.addEventListener("click", (e) => {
  const card = e.target.closest?.("[data-block]");
  if (card) send(Number(card.dataset.block));
});
