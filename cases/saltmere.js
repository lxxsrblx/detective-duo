// Case data. Answers are stored as SHA-256 hashes of the normalised answer
// (lowercase, letters+digits only) so they aren't readable in the source.
window.CASE = {
  id: "saltmere-1994",
  title: "Who Killed Edie Marsh?",
  tagline: "Pell Island, Maine · September 17, 1994",
  briefing: `
    <p>On the night of the Harvest Regatta, <b>Edith "Edie" Marsh</b>, 34, bookkeeper of the Pell Island Fishermen's Co-op, was found dead in the old cannery office.</p>
    <p>Within a day the sheriff arrested <b>Tom Dacey</b>, a drifter who'd been sleeping in the cannery shed all summer. He was convicted in four months. He has been in Thomaston State Prison for 30 years and he says he didn't do it.</p>
    <p>Last week a box of the original case file turned up in a county storage unit, and nobody ever read it properly. <b>It's yours now.</b></p>
    <p class="mission">Your job: work out when Edie really died, follow the money, and put the right person behind bars. Read everything. Not all of it is as it seems.</p>`,
  objectives: [
    {
      q: "Tom Dacey was convicted for a murder at 11:40 PM. At what time was Edie actually killed?",
      placeholder: "e.g. 10:05",
      hint: "Look at what the sheriff's report says about her wristwatch, then at what the coroner's note says that doesn't fit.",
      answers: ["c4ed8e89485d94f74489c8120a6734bb7a9ebdd906328e22a7d89a79be6513cf", "6fb8b7b346888ca6a78742242a3ec83bc757260a8d66b61eeab40131b31790f5"],
      unlocks: 1,
      solved: "That's the time. And it blows Tom's conviction wide open. New files have been added to the evidence box."
    },
    {
      q: "Edie found something in the co-op's books. Which vendor is fake?",
      placeholder: "Vendor name",
      hint: "Edie checked vendors by phone and by invoice number. Which one failed every check?",
      answers: ["e7441d0ce7a92cfa741bfef0c05ae719b4ff95cc8487f5ef5e7649cc96a1899d", "b7b007016bb3753bc4ae10015ebe591024c1845c0541afddbdc7b8c2e10849ee", "444242ac7f92904c82cff4510d41eeeb2d4e8c992e6317313140cd5a7aa47786"],
      unlocks: 2,
      solved: "Right, that vendor is a shell. Someone was skimming the co-op. The last files are in."
    },
    {
      q: "Who killed Edie Marsh?",
      placeholder: "Full name",
      hint: "Whose alibi has a hole in it at exactly the time you found in objective 1? Compare the statements against the newspaper photo.",
      answers: ["66bd2b5df73a86cec066678f7cadd7872453d28c57b32a881d5d589d157be6d3", "bc54dd095be5d4cd37a68383937e6a0b2711716daa0ee35cff4c5462be03ebd2", "4a0f3913a8899e2868d676944f860a2ca18a96284ea6db9847385f6395e82a57"],
      unlocks: null,
      solved: ""
    }
  ],
  epilogue: `
    <p><b>Case closed.</b> Walter Pruitt, the co-op treasurer, had been skimming for three years through a fake vendor, Gull Rock Marine Supply. Edie found it, and gave him the weekend to come clean before she went to the board.</p>
    <p>At 9:00 he "took a phone call" at the Lodge dinner, drove to the cannery, and confronted her. She fought back, and her watch broke at 9:17. He was back in his chair before the 9:30 toast, then pointed the sheriff at the drifter in the shed.</p>
    <p>Tom Dacey was on the 8:50 ferry the whole time. Nobody asked.</p>
    <p class="mission">Tom walks out on Monday. Nice work, detectives.</p>`,
  suspects: [
    { name: "Tom Dacey", role: "Convicted · drifter", note: "Slept in the cannery shed. Says he left on the evening ferry. Nobody checked." },
    { name: "Walter Pruitt", role: "Co-op treasurer", note: "Pillar of the community. Says he never left the Lodge head table." },
    { name: "Lorna Vance", role: "Edie's sister-in-law", note: "Argued with Edie that week. Stands to inherit her half of the boat shop." },
    { name: "Gil Marsh", role: "Edie's husband", note: "Lobsterman. Says he was out hauling traps all night." },
    { name: "Dep. Ray Hollis", role: "Lead deputy", note: "Ran the investigation. Something in Edie's diary has his initial on it." }
  ],
  docs: [
    // ---------- SET 0: available from the start ----------
    { set: 0, kind: "report", title: "Sheriff's Incident Report", meta: "Knox County Sheriff · Case 94-0917",
      body: `<p><b>Date/time of call:</b> 11:40 PM, Sat 17 Sep 1994<br><b>Location:</b> Old cannery office, Pell Island<br><b>Victim:</b> Edith Marsh, F, 34</p>
      <p>Victim found by night watchman on the floor of the cannery office. Blunt-force injury to the head. Office in disorder; ledger shelf emptied.</p>
      <p>Victim's wristwatch (Timex) found cracked, <u>stopped at 9:17</u>. Damage consistent with a struggle; <i>time reading disregarded as unreliable.</i></p>
      <p>Suspect T. Dacey located in cannery shed at 12:30 AM, blood on sleeve (Dacey states fish-hook cut, wound confirmed). Prior vagrancy arrests. Taken into custody.</p>
      <p>Time of death established as approx. 11:30 PM, shortly before discovery. — Dep. R. Hollis</p>` },
    { set: 0, kind: "report", title: "Coroner's Preliminary Note", meta: "Dr. A. Penhallow · 18 Sep 1994",
      body: `<p>Body temp at 12:15 AM: 31.4 °C in a 14 °C room. Rigor beginning in jaw and neck. Livor fixed.</p>
      <p><i>These findings suggest death occurred well over two hours before discovery.</i> I have flagged this to the deputy; he advises the cold room may have skewed the reading. Note for file.</p>
      <p>Trace: navy <u>wool fibres</u> under the right fingernails. Tom Dacey's canvas jacket is not wool. Lab to follow.</p>` },
    { set: 0, kind: "transcript", title: "Interview: Tom Dacey", meta: "18 Sep 1994 · 40 min · Dep. Hollis",
      body: `<p><b>HOLLIS:</b> Where were you last night between eight and midnight?</p>
      <p><b>DACEY:</b> Got the early ferry off the island. I was going to the mainland for work Monday and I wanted a bed that wasn't a shed. Came back on the late boat because the hostel wanted cash I didn't have.</p>
      <p><b>HOLLIS:</b> Anyone see you?</p>
      <p><b>DACEY:</b> The ferry man. I paid for the ticket, I've got the stub.</p>
      <p><b>HOLLIS:</b> Stubs are easy to come by, Tom.</p>
      <p><i>[Interview ended by deputy.]</i></p>` },
    { set: 0, kind: "list", title: "Inventory of Dacey's Belongings", meta: "Property room · 18 Sep 1994",
      body: `<ul><li>Canvas jacket, brown, bloodied sleeve</li><li>Fishing knife, small</li><li>$3.40 in coins</li><li>Paperback, <i>The Old Man and the Sea</i></li><li><b>Ferry stub:</b> Saltmere–Pell Island Line, Sat 17 Sep, <u>DEP 8:50 PM</u>, one way, "Dacey T." <i>(Annotation: "from earlier trip, no relevance")</i></li></ul>` },
    { set: 0, kind: "transcript", title: "Statement: Walter Pruitt", meta: "Co-op treasurer · 18 Sep 1994",
      body: `<p>I sat at the head table at the Lodge dinner from 7:30 on. Edie came in at about 8 and left around 8:30, said she had "ledger business" at the cannery. I never left my seat except for the washroom, once, <u>briefly</u>. I stayed for the toast and the speeches and drove home after eleven.</p>
      <p>I'd hate to speak ill, but that Dacey fellow was always hanging around the cannery. I told Edie more than once.</p>` },
    { set: 0, kind: "transcript", title: "Statement: Lorna Vance", meta: "Edie's sister-in-law · 18 Sep 1994",
      body: `<p>I was at the Harbor Hall dance from eight till midnight, ask anyone, I danced with half the island.</p>
      <p>Yes, Edie and I had words on Wednesday. About the boat shop. Families do that. I'd never… I can't even say it.</p>` },
    { set: 0, kind: "transcript", title: "Statement: Gil Marsh", meta: "Edie's husband · 18 Sep 1994",
      body: `<p>I was out on the <i>Margaret Ann</i> from six, hauling past Gull Rock ledge. Didn't hear a thing until the harbormaster raised me on the radio at five to midnight. I came straight in.</p>` },
    { set: 0, kind: "diary", title: "Page from Edie's Diary", meta: "Found in victim's purse · undated",
      body: `<p class="hand">R. — I can't keep doing this. Gil deserves better and so do you. I'm ending it Saturday, and then I'm going to fix the other thing, the books.</p><p class="hand">Please don't make this harder.</p>` },

    // ---------- SET 1: unlocked after objective 1 ----------
    { set: 1, kind: "ledger", title: "Co-op Ledger, Aug–Sep 1994", meta: "Edie's working copy, pencil notes",
      body: `<table>
        <tr><th>Vendor</th><th>Inv #</th><th>Monthly</th><th>Edie's tick</th></tr>
        <tr><td>Harbor Diesel</td><td>HD-2210</td><td>$1,840</td><td>✔ called</td></tr>
        <tr><td>Pell Island Ice Co.</td><td>PI-0388</td><td>$620</td><td>✔ called</td></tr>
        <tr><td>Saltmere Net &amp; Twine</td><td>SNT-71</td><td>$455</td><td>✔ called</td></tr>
        <tr><td>Gull Rock Marine Supply</td><td>—</td><td>$2,000</td><td>?? no answer</td></tr>
        <tr><td>Kessler Bait</td><td>KB-512</td><td>$390</td><td>✔ called Sep 15</td></tr>
        <tr><td>Tidewater Insurance</td><td>TW-9930</td><td>$710</td><td>✔ called</td></tr>
      </table>
      <p class="hand">Only one vendor has no invoice, no number I can reach, and isn't in the Pell Island directory. All its cheques are endorsed to the same account, ending 4471. Round figures every month. Who is this?</p>` },
    { set: 1, kind: "letter", title: "Edie's Letter to Dana", meta: "Posted 14 Sep 1994 · returned to sender",
      body: `<p>Dear Dana,</p><p>I found something in the books and it's bad. Money going out to a supplier that doesn't exist, for years. I'm going to give the person responsible one chance to explain themselves on Saturday night, face to face, at the cannery, before I take it to the board on Monday.</p>
      <p>Please don't tell anyone yet. I don't want to wreck a life if there's an innocent reason. I can't think of one.</p><p>— E.</p>` },
    { set: 1, kind: "log", title: "Saltmere–Pell Island Ferry Log", meta: "Captain's log · Sat 17 Sep 1994 · never requested",
      body: `<p><b>8:50 PM dep. Pell Island → Saltmere</b>, arr. 9:30. Six passengers, including a man in a brown canvas jacket who paid cash and asked for a stub.</p>
      <p>Return run: dep. Saltmere 10:40 PM, arr. Pell Island 11:20, four passengers.</p>
      <p class="hand">Cannery is a 20 minute walk from the Pell Island dock. Anyone on the 8:50 left the island before 9:00.</p>` },
    { set: 1, kind: "log", title: "Harbor Radio Log", meta: "Harbormaster · Sat 17 Sep 1994",
      body: `<p>9:10 PM, <i>Margaret Ann</i> (G. Marsh) calls in from Gull Rock ledge, six miles out. Reports engine trouble, working on it, will stay out. 11:55 PM, notified of incident, returning.</p>` },
    { set: 1, kind: "log", title: "Sheriff's Station Duty Log", meta: "Dispatcher · Sat 17 Sep 1994",
      body: `<p>8:45 PM Dep. Hollis in, desk duty. Phone calls logged 8:50, 9:05 and 9:22. 9:40 PM Hollis out for patrol.</p>
      <p class="hand">Hollis was at the station through 9:17. He's not the killer. He may be a fool, and an adulterer, but he's not the killer.</p>` },

    // ---------- SET 2: unlocked after objective 2 ----------
    { set: 2, kind: "form", title: "PO Box Application: Box 14", meta: "Pell Island Post Office · 1991",
      body: `<p><b>Business name:</b> Gull Rock Marine Supply<br><b>Applicant:</b> signature illegible<br><b>Clerk's note:</b> "Co-op man. Collects every other Friday, always in a good suit. Pays rent in cash."</p>` },
    { set: 2, kind: "form", title: "Bank Record: Account 4471", meta: "Penobscot Savings · subpoenaed",
      body: `<p><b>Account:</b> ending 4471, opened March 1991<br><b>Holder:</b> <u>Walter A. Pruitt</u><br><b>Deposits:</b> $2,000 each month from the Pell Island Fishermen's Co-op, to "Gull Rock Marine Supply".</p>` },
    { set: 2, kind: "news", title: "Island Courier: Regatta Photo", meta: "Sun 18 Sep 1994, page 3",
      body: `<p><b>THE MASTER'S TOAST.</b> Lodge Master Hal Brewer raises a glass at <u>9:20 PM</u>, Saturday night.</p>
      <p>Head table, left to right: Hal Brewer, Mrs. Brewer, <b>[empty chair, place card reads "W. PRUITT"]</b>, Rev. Aldous.</p>
      <p><i>"Treasurer Pruitt was called to the telephone a little before nine. He's late back!" joked Brewer. Mr. Pruitt, in his customary navy wool blazer, returned for the 9:30 speeches.</i></p>` },
    { set: 2, kind: "list", title: "Cannery Key Register", meta: "Co-op records",
      body: `<ul><li>Key 1: Bookkeeper (E. Marsh). <i>Recovered from victim's pocket.</i></li><li>Key 2: Treasurer (W. Pruitt)</li></ul><p>Office door was found <b>unlocked, unforced</b>. The Lodge is 6 minutes from the cannery by truck.</p>` }
  ]
};
