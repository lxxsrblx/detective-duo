// A made-up case just for tools/test.mjs. It shares nothing with the real ones.
const doc = (title, extra = {}) => ({ title, kind: "report", meta: "Test desk", body: `<p>${title} says very little.</p>`, ...extra });

export default {
  id: "test-case", title: "Who Killed the Test Dummy?", tagline: "Nowhere", difficulty: 1, caseNo: "000",
  facts: [{ k: "Victim", v: "A dummy" }],
  briefing: "<p>A dummy was found.</p>",
  epilogue: "<p>It was the butler.</p>",
  call: { after: 1, who: "Wanda Witness", role: "Neighbour", open: "Quickly now.", questions: [
    { id: "a", q: "What did you hear?", a: "A thud." }, { id: "b", q: "Who was there?", a: "Nobody." }, { id: "c", q: "What time?", a: "Late." }] },
  night: [{ t: "1:00", text: "First thing" }, { t: "2:00", text: "Second thing" }, { t: "3:00", text: "Third thing" }, { t: "4:00", text: "Fourth thing" }],
  scene: [{ t: "1:00", text: "It began.", clue: "Confession" }, { t: "2:00", text: "It ended.", clue: "A File Never Touched" }],
  lab: [
    { id: "hall", doc: "Photo: The Hall", test: "Look for prints", result: "Prints of a butler's glove." },
    { id: "one", doc: "First Report", test: "Check the ink", result: "Ordinary ink." },
    { id: "two", doc: "Second Report", test: "Check the paper", result: "Ordinary paper." },
    { id: "late", doc: "Confession", test: "Check the signature", result: "Too late to matter." }],
  objectives: [
    { q: "What is the password?", placeholder: "one word", hint: "It is the first Greek letter.", answers: ["alpha"], message: "Yes." },
    { q: "Who killed the dummy?", placeholder: "name", hint: "Read the confession.", answers: ["Basil Butler", "Butler"], theory: { motive: ["Second Report"], means: ["Confession"], opportunity: ["Photo: The Hall"] }, message: "Solved." },
  ],
  docs: [
    doc("First Report"),
    doc("Second Report"),
    { title: "Photo: The Hall", kind: "photo", meta: "Test desk", body: `<img class="print" src="assets/img/ph-hall.webp" alt="A hall">` },
    ...Array.from({ length: 10 }, (_, i) => doc(`Filler File Number ${i + 1}`)),
    doc("Confession", { stage: 1 }),
    doc("A File Never Touched", { stage: 1 }),
  ],
  quotes: [{ from: "Basil Butler", id: "where", to: "Connie Cook", text: "Polishing? He was in the pantry with me.", breaks: "kitchen" }],
  more: { "Connie Cook": { tells: ["She drops the ladle.", "She wipes her hands."] }, "Basil Butler": { about: ["A picture.", "A column.", "A note.", "A word."], tells: ["His collar is tight."], files: { "First Report": "That report again." },
    round2: { opens: "hard", soft: "Still kind.", hard: "Very well, sharply then.", extra: "Between us, count the spoons." } } },
  suspects: [
    { name: "Basil Butler", cop: { opens: "soft", soft: "That is kind.", hard: "How rude.", extra: "Between us, mind the soup." }, role: "Butler", note: "Polite.", intro: "He waits.", deflect: ["I could not say."], talk: [{ id: "where", q: "Where were you?", a: "Polishing." }] },
    { name: "Connie Cook", role: "Cook", note: "Busy.", intro: "She stirs.", deflect: ["No idea."], talk: [{ id: "saw", q: "What did you see?", a: "Soup." }, { id: "kitchen", q: "Were you in the kitchen all night?", a: "All night.", lie: { proof: ["Second Report"], crack: "I stepped out once." } }] },
  ],
  links: [{ a: "d:First Report", b: "s:Basil Butler", text: "The report names him." }],
};
