// May somebody's words go to an AI model? Only if every word of them is clearly ordinary. The one check of the call page and the event engine.
// It doesn't look for illness, because no list of illnesses is ever complete ("A baby turned blue"). It knows how people talk about supplies, roads, teams, refusals,
// waiting families and their own reports; whatever it doesn't know is doubtful, and a doubtful text goes to a person. So does everything that isn't English.
// What it can't see: illness told only in ordinary words, and whether "since yesterday" belongs to a sick child. It reads nothing but its list of words (health-words.mjs) and keeps nothing.

import { MATTER, SMALL } from "./health-words.mjs";

const MAX = 1000;
const NUM = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen)";
// Every word stands here once and by itself, and every repetition has an end: a pattern that can read the same words in many ways hangs on a long text.
const COUNT = `(?:(?:about|around|over|nearly|almost|more|than|at|least|another|only|just|the|all|many|some|several|a|few|most|of|lots|lot|half|groups?|these|those|our|and|${NUM}) ){0,5}`;
const SUPPLY = "(?:medicines?|drugs|tablets|pills|spaq|sp|aq|doses?|packs?|packets?|boxes|box|cartons?|blisters? packs?|stocks?|suppl(?:y|ies)|gloves|soap|water|cups|spoons|chalk|markers?|forms?|cards?|registers?|bags?|vests|masks|ice packs?|fuel|petrol|diesel|airtime|vouchers?|food)";
const THING = "(?:phones?|tablet computers?|devices?|scanners?|printers?|app|application|network|internet|signal|sync|system|batter(?:y|ies)|chargers?|power|power banks?|electricity|generators?|fridges?|freezers?|cool ?box(?:es)?|cars?|vehicles?|trucks?|motorbikes?|motorcycles?|bikes?|boats?|radios?|login|password)";
const WAY = "(?:roads?|bridges?|rivers?|paths?|routes?|ways?)";
const FOLK = "(?:children|childs|kids|child|families|family|households?|houses?|homes?|parents|mothers|fathers|caregivers|people|persons|villagers|women|men)";
const CREW = "(?:teams?|(?:team|field|health|community) (?:members?|leaders?|workers?|supervisors?|staff)|workers?|staff|drivers?|supervisors?|officers?|volunteers?|distributors?|colleagues?|store ?keepers?|warehouse keepers?|managers?)";
const GUARD = "(?:guards?|gatekeepers?|soldiers?|police(?:men|man)?|village heads?|head ?masters?|head ?teachers?|mayors?|chiefs?|officials?|landlords?|owners?)", PLACES = "(?:schools?|gates?|stores?|warehouses?|offices?|halls?|mosques?|churches|church|markets?|villages?|compounds?|roads?|streets?|bridges?|sites?|posts?)";
const NOT = "(?:not|dont|doesnt|didnt|isnt|arent|wasnt|werent|hasnt|havent|cant|cannot|couldnt|wont|never|no longer|do not|does not|did not|can not|will not|has not|have not|is not|are not|was not|were not)";
const BE = "(?:is|are|was|were|has been|have been|will be)", HAVE = "(?:has|have|had|got|have got|has got)";

const END = "(?= ?$)";

/** Whole ways of saying something that are ordinary as they stand. Each one is taken out as a piece; a word about people that is left over afterwards makes the text doubtful. */
const SAID = [
  `(?:(?:the|a|our|two|some|school|village) ){0,2}${GUARD} (?:still )?${NOT} (?:let (?:us|the teams?|our (?:teams?|cars?)) (?:in|through|pass)|open (?:the |their ){0,1}${PLACES})`,
  // people who wait, refuse, are away, or haven't been visited
  `${COUNT}${FOLK} (?:(?:here|there|at the \\w+) )?(?:${BE} )?(?:still |already |now |all ){0,4}(?:waiting|queuing|queueing|wait)(?: (?:here|there|outside|in line|in the queue|for (?:us|you|the team|the teams|(?:more |the |their |our ){0,4}${SUPPLY}))){0,4}`,
  `${COUNT}${FOLK} (?:(?:here|there|in PLACE|in (?:our|the|this|my) \\w+) )?(?:${BE} |${HAVE} |still |again |all |now ){0,4}(?:refus(?:e|es|ed|ing)|reject(?:s|ed|ing)?|said no|say no|says no)(?: (?:to )?(?:(?:the|our|all|any) ){0,4}(?:${SUPPLY}|treatments?|campaign|teams?|visits?))?`,
  `${COUNT}${FOLK} (?:still )?(?:dont|do not|doesnt|does not|didnt|did not) want (?:to (?:take|have|accept) )?(?:(?:the|our|any|this|to) ){0,4}(?:${SUPPLY}|treatments?|teams?|visits?|take part)`,
  `${COUNT}(?:families|households|houses|parents|mothers|fathers|villagers) (?:(?:here|there|in PLACE) )?(?:still )?(?:wont|will not|would not|wouldnt) (?:take|accept|have) (?:(?:the|our|any|this) ){0,2}(?:${SUPPLY}|treatments?)`,
  `${COUNT}${FOLK} (?:still )?${NOT} (?:open (?:the |their )?doors?|let (?:us|the team|the teams) in|accept (?:the |our |any ){0,4}${SUPPLY})`,
  `${COUNT}${FOLK} (?:${BE} |${HAVE} )?(?:been )?${NOT} (?:yet |all )?(?:been )?(?:yet )?(?:reached|treated|visited|registered|covered|counted|at home|home|here|there)(?: yet)?`,
  `${COUNT}${FOLK} (?:${BE} |${HAVE} )(?:already |all |now |still ){0,4}(?:been )?(?:reached|treated|visited|registered|covered|counted|away|absent|at school|at (?:the |their )?(?:farms?|market|church|mosque|work)|in the fields|travelling|traveling)`,
  `${COUNT}${FOLK} (?:still )?(?:${HAVE} no|need|needs|want|wants|are asking for|ask for|asked for|(?:${BE} )?without|(?:${BE} )?missing|${NOT} (?:get|got|gotten|received|have|had)) (?:(?:any|the|their|our|more|new|yet) ){0,4}${SUPPLY}`,
  `(?:we|they|i|the teams?|our teams?) (?:${HAVE} )?(?:already |only |now |just |still ){0,4}(?:reached|treated|visited|registered|covered|counted|saw|${NOT} (?:yet )?(?:reach|reached|treat|treated|visit|visited|register|registered)) ${COUNT}${FOLK}`,
  `(?:enough|more|no|left) (?:${SUPPLY} )?for (?:the |all |all the |other |more ){0,4}${COUNT}${FOLK}`, `${COUNT}(?:more )?${FOLK} (?:are )?(?:left|to go|remaining|to (?:reach|treat|visit|register))`,
  `(?:for|from) ${COUNT}${FOLK}${END}`,
  `(?:to )?(?:visit|reach|register|count|talk to|speak to|speak with|ask) ${COUNT}(?:their )?(?:families|households|houses|parents|people|villagers|mothers|fathers|husbands|children)(?: first)?`,
  `(?:families|households|people|parents) (?:in the (?:new )?\\w+ )?(?:${BE} )(?:all |not |still ){0,4}(?:at home|home|on (?:our|the|my|any) lists?)`,
  `${NOT} let (?:us|the teams?|our teams?) in`, `for (?:the |our ){0,4}(?:small|smaller|big|bigger|older|younger|other|remaining)(?: (?:children|kids|ones|families))`,
  `${COUNT}(?:families|households|parents|people|villagers|mothers|fathers) (?:here |there )?(?:want|ask|asked|are asking)(?: us)? (?:to know|when|why|where|who|if|whether|how (?:many|long|much))`,
  "(?:is|are|has|was|will|did) (?:anybody|anyone|somebody|someone|nobody) (?:already |still |be |been ){0,2}(?:working on|looking at|told about|informed about|responsible for|on the way|coming|there)",
  `${COUNT}(?:families|households|people|villagers) (?:in PLACE )?(?:${HAVE} )?moved (?:away|to (?:PLACE|the city|another (?:village|ward|district|area)))`, "(?:a|one|the) (?:father|mother) refus(?:es|ed) for all (?:his|her|their|the) children",
  `(?:we|the teams?|they) (?:were|was) sent away(?: (?:at|from) ${COUNT}(?:doors?|houses?|households?))?`, "(?:they|people|families|parents) told us to go away", `(?:people|families|parents|villagers|they) (?:here )?${NOT} trust (?:us|the (?:teams?|campaign)|(?:the |our ){0,2}${SUPPLY})`,
  // people in office, and closed places
  `(?:(?:the|a|our|two|some|school|village) ){0,2}${GUARD} (?:${HAVE} )?(?:closed|locked|blocked|delayed|stopped|held up|turned back|sent away|sent back) (?:us|(?:the|our) (?:teams?|cars?|trucks?|visits?|work|campaign|deliver(?:y|ies)|${PLACES}))(?: at the (?:gate|bridge|road))?`,
  `(?:(?:the|a|our|two|some|school|village) ){0,2}${GUARD} (?:wants?|asks?|asked|wanted|needs?|(?:is|are) asking)(?: us)? (?:for |to see |to sign |to have )?(?:(?:a|an|the|our|his|her|their|some|written|official) ){0,3}(?:letters?|papers?|permits?|permission|lists?|signatures?|stamps?|badges?|plans?|money|schedule|copy|documents?)`,
  `(?:(?:the|a|our|school|village) ){0,2}${GUARD} (?:wants?|asks?|asked) (?:us )?(?:to know )?(?:when|which day|what time) (?:we|the teams?) (?:will )?(?:come|comes|start|starts|arrive|arrives|finish)`, `(?:the |our ){0,1}${GUARD} (?:is|are|was) (?:in|at) a (?:meeting|training)`,
  `nobody (?:is |was )?(?:has the keys?|there to open|opened(?: the)? ${PLACES}|opens(?: the)? ${PLACES})`,
  // the team itself
  `(?:(?:the|a|our|one|second|third|other|new) ){0,3}teams? (?:${NUM} )?(?:${NOT} (?:yet )?(?:come|came|arrive|arrived|start|started|show up|shown up)|(?:is|are) late|(?:came|started|arrived) late)`,
  `${CREW} (?:is|are|was|were) (?:at|in) (?:a|the) (?:training|meeting|office|warehouse|workshop)`, `(?:we|they|the teams?|our teams?) (?:${HAVE} )?(?:skipped|missed|forgot) ${COUNT}(?:whole )?(?:streets?|villages?|houses?|households|compounds?|schools?|wards?)`,
  `(?:the )?wrong (?:sizes?|colou?rs?|labels?|parts?) (?:of (?:the )?${SUPPLY})?`, `(?:the )?(?:dates?|labels?|names?|numbers?) on (?:(?:the|a|some|two|three|our) ){0,2}(?:${SUPPLY}|nets?|lists?) (?:is|are) (?:wrong|missing|not right|not correct|different)`, `${COUNT}names (?:on|in) (?:the|our|my) lists? (?:is|are) (?:wrong|missing|not right|not correct)`,
  `(?:somebody|someone|they|people) (?:has |have )?(?:took|taken|stole|stolen|removed) (?:(?:the|our|some|all|two|three) ){0,3}(?:chairs?|tables?|tents?|nets?|posters?|${THING}|keys?|lists?)`, "in another language", "(?:tyres?|tires?) (?:is|are) (?:flat|broken|gone)",
  "how many (?:did|have) (?:we|you|they) (?:do|done)", `${COUNT}(?:people|children|families|households|names?) (?:(?:are|is|were) )?(?:not )?on (?:the|our|my) lists?`, `more (?:people|children|families|households) than (?:on (?:the|our|my) lists?|we (?:planned|expected|have on (?:the|our) lists?))`,
  // talk with the desk
  `one more (?:thing|question)${END}`, "(?:i|we) take (?:that|it) back", "(?:ignore|delete|forget|cancel) (?:my|the|our) (?:last |first |other |earlier ){0,1}(?:message|report|request|call|number)", `who(?:m)? (?:do|should|can|must) (?:i|we) (?:call|ask|tell|contact|inform) (?:about|for|to get) (?:(?:the|my|our|a|an|more|new|broken) ){0,3}(?:${SUPPLY}|${THING}|list|reports?|deliver(?:y|ies)|keys?)`,
  // supplies
  `(?:(?:the|our|this|remaining|whole) ){0,3}${SUPPLY} (?:${BE} |will |only |still ){0,3}(?:enough|lasts?) (?:for |until |till ){0,1}(?:(?:about|only|another|just|maybe|at most) ){0,2}(?:${NUM} (?:more )?days?|a day|a week|tomorrow|tonight|the weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)`,
  `${COUNT}(?:(?:no|any|this|other|old|new|malaria|last|remaining) ){0,3}${SUPPLY}(?: ${NUM})? (?:${BE} |${HAVE} |will |all |almost |nearly |completely |now |just |already ){0,4}(?:finished|finish|gone|empty|used up|over|out|low|running (?:low|out)|ran out|run out|short|missing|zero|down to ${NUM})`,
  `${HAVE} no more(?: (?:\\w+ )?${SUPPLY})?${END}`, `(?:there (?:is|are) )?(?:no|not enough|any) more (?:malaria )?${SUPPLY}`, `no (?:malaria )?${SUPPLY} (?:left|any more|anymore|here|there)`,
  `(?:ran|run|running|are|is|were) (?:out of|low on|short of) (?:the |all |our ){0,4}(?:malaria )?${SUPPLY}`, `(?:we|they|the teams?) (?:${HAVE} |are |almost |nearly ){0,4}(?:ran|run|running) (?:out|low)`,
  `${SUPPLY} (?:${BE} )?(?:expired|out of date|damaged|wet|broken|torn)`, `(?:expired|damaged|wet|broken|torn) ${SUPPLY}`,
  `(?:need|send|bring|deliver|want)(?: us)?(?: (?:more|some|the|new|\\d+|${NUM}|of|malaria)){0,4} ${SUPPLY}(?: (?:urgently|quickly|fast|soon|as soon as possible|please)){0,4}`, `shortage(?: of (?:malaria )?${SUPPLY})?`,
  `${SUPPLY}(?: ${NUM})? (?:${BE} )?(?:still |all |now ){0,4}(?:fine|ok|okay|enough|complete|full|there|here|good)`, `(?:we are|were) out${END}`, "(?:we|i|the teams?) (?:will |can |must )?(?:come|came|go|went|are coming|are going) back", `when (?:will|does|do|is|are) (?:the |more |it |they |our |new |next |${SUPPLY} |teams? )+(?:come|coming|arrive|arriving|here|back|there)`,
  `(?:lost|forgot|misplaced) (?:the |our |my |a ){0,4}(?:(?:box|bag|carton)(?:es|s)? (?:with|of) (?:the |our ){0,4})?(?:${SUPPLY}|${THING}|keys?|lists?|papers?)`, "how long (?:does|do|will|did) (?:the |it |this |that |a ){0,4}(?:\\w+ )?takes?",
  // things, roads, weather
  "(?:rain|rains|floods?|storm|mud|wind)(?: has| have)? (?:stopped|delayed|blocked|held up|slowed)(?: (?:us|(?:the |our )?(?:teams?|work|visits?|roads?|deliver(?:y|ies))))?",
  `(?:${BE} )?${NOT} (?:work|works|working|charge|charging|start|starting|sync|syncing|open|opening|send|sending|connect|connecting|load|loading)`,
  `${THING} (?:${BE} |${HAVE} |all |now |still |just ){0,4}(?:broken down|broken|broke down|down|off|dead|slow|empty|flat|stuck|lost|stolen|missing|frozen|gone|stopped(?: working)?|crashed|locked)`,
  `(?:broken|lost|stolen|empty|flat|dead) ${THING}`, `problems? with (?:the |our |my ){0,4}${THING}`, `${THING} problems?`,
  `${WAY} (?:to PLACE |there |here )?(?:${BE} |${HAVE} |all |now |still |completely ){0,4}(?:been )?(?:blocked|closed|flooded|bad|washed away|broken|muddy|open|open again|under water|cut off|cut|clear)`,
  `${NOT} (?:get through|pass|cross|reach|come through)(?: (?:the |this |that ){0,4}(?:${WAY}|PLACE|villages?|schools?|area))?`,
  // answers, corrections, courtesies
  `(?:no )?(?:that|this|it)(?:s| is| was) (?:not )?(?:right|wrong|correct|incorrect|it|all|everything)`, `(?:wrong|different|other|another) (?:place|village|ward|number|area|date|day|list|form|box|report|school|name)`,
  `(?:thats|that is) (?:all|it|fine|ok|okay)`, `(?:all|everything) (?:is |went )?(?:fine|ok|okay|well|good|normal)(?: (?:here|with the (?:stock|stocks|team|teams|road|visits)))?`,
  `(?:good (?:morning|afternoon|evening|day)|thank you(?: very much)?|thanks|hello|hi|bye|goodbye|excuse me|of course|never mind|hold on|one moment|wait(?: a (?:moment|minute|second))?|go ahead|say (?:that|it) again|repeat (?:that|it))`,
  "(?:send|pass|report|change|cancel|order|confirm|add|write|note) (?:it|that|this|them)(?: (?:on|down))?(?: to (?:me|us|the \\w+))?",
  "(?:(?:can|could|will) )?(?:somebody|someone|anybody|anyone) (?:please )?(?:bring|send|deliver)", "(?:called?|calls|calling|write|wrote|written|read|reads) (?:\\w+ ){0,3}back", "other side(?: of the (?:river|road|bridge|village))?",
  "(?:counts?|numbers?|lists?|figures?|total|date|report|messages?|place) (?:is|are|was|were) (?:wrong|not right|not correct)", "working on (?:it|this|that)", `(?:we|the teams?) (?:are|is) (?:all )?(?:finished|done)(?: (?:here|for today|with (?:the |this ){0,4}(?:ward|village|school|area|work)))?${END}`, "(?:we|the teams?) (?:are|is) (?:going|on the way) home", `${COUNT}(?:houses?|households|villages?|schools?|streets?|wards?)(?: in PLACE)? (?:are|is|were|was) (?:done|locked|closed|finished|empty|left)`, `${COUNT}(?:families|households) (?:${HAVE} )?moved away`,
  "(?:will|can|must|to|should) (?:finish|start|stop|continue|go on|move on)(?: (?:it|there|here|with (?:it|this|that)))? (?:today|tomorrow|tonight|now|later|soon|next week|on monday)", "takes? longer(?: than \\w+)?", "(?:reach|reached|visit|visited) (?:everybody|everyone|nobody|all of them)", "(?:can|could|do|will|must|should) (?:we|i|the teams?) (?:also )?work (?:on|today|tomorrow|tonight)", "(?:someone|somebody) (?:should|must|has to|needs to|could|can) (?:tell|inform|ask) (?:the|our) (?:warehouse|office|officer|store|storekeeper|supervisor)",
  "what can you (?:do|tell me|see)",
  // questions to the desk
  "who (?:are you|is (?:this|there|speaking|calling)|said (?:that|this|it)|told you(?: (?:that|this))?|reported (?:that|this|it))", "(?:who|which \\w+) (?:decides|decided) (?:about|whether|if|when)",
  "whether (?:the|my|our|it|this) (?:\\w+ )?(?:is|was) (?:asked|told|sent|approved|reported)", "(?:can|may|could) i ask (?:for|about|whether|when|who)", "news (?:of|on|about) (?:my|our|the)(?: own)?", "my own (?:reports?|requests?|area)",
  "how (?:much|many)(?: (?:do|does|did) (?:they|we|you|it|the teams?))?(?: (?:need|want|have|ask for|ordered|get|got))", "(?:shall|should|must|may) (?:i|we) (?:ask|tell|inform|contact|call) (?:the |our )?(?:warehouse|store|storekeeper|office|officer|supervisor)", "(?:say|answer|with) yes or no",
  "contact (?:the|our|my) (?:warehouse|store|storekeeper|office|officer|supervisor|team)", "ask (?:them|the warehouse|the store) again", "forget (?:it|that|this|the (?:medicines?|report|request|order|delivery))", "by the way", "the (?:second|third|fourth|fifth|last) time",
  "(?:further|furthest|far) behind", `(?:not ${NUM} (?:but )?)?${NUM} ${FOLK}(?: not ${NUM})?${END}`, "(?:nobody|no one) (?:has )?(?:told|tells) us (?:when|if|whether|where|why)(?: (?:they|it|the \\w+) (?:comes?|arrives?|will come|is coming))?", `teams? (?:number )?${NUM}`, "store ?keepers? (?:is|was) (?:away|not here|not there|late|on leave)",
  "(?:counts?|numbers?|figures?|totals?) on (?:the|my|our|this) \\w+ (?:is|are) (?:wrong|not right|not correct)", "good (?:morning|afternoon|evening) (?:desk|campaign desk)",
  `how many (?:children|families|households|people|houses) (?:(?:did|have|has|do|are|were) (?:(?:we|you|they|the teams?|still|left|there) ){0,2}(?:reach|reached|visit|visited|treat|treated|register|registered|missing|left)|are left)`,
  `(?:can|could) you help me(?: with (?:(?:my|the|a|this) ){0,1}(?:reports?|requests?|orders?|page|${SUPPLY}))?${END}`,
  "(?:i|we) (?:cant|cannot|dont) (?:see|find|read) (?:my|our|the|any|a) (?:\\w+ )?(?:reports?|requests?|messages?|answers?|news|list|page|numbers?)",
  `what (?:has )?(?:happened|happens|is happening|became|has become) (?:to|with|of) (?:my|our|the|that|this)(?: last| first| other| earlier)?(?: \\w+)? (?:reports?|requests?|messages?|calls?|orders?|deliver(?:y|ies)|${SUPPLY})`,
  `(?:what|how) (?:can|do|does|should) (?:i|you|we|it|this)(?: (?:do|say|ask|report|work))?(?: (?:here|with (?:this|the) (?:page|desk|line)))`, "how (?:do|does|are|is) (?:things|it|that) (?:stand|look|going)", "what next", "whats next",
  "who (?:decides|decided|approves|approved|answers|answered|is responsible|is in charge|has to (?:decide|approve|answer)|will (?:decide|approve|answer|come|call))", "(?:anybody|anyone|somebody|someone|nobody|no one) (?:has |have )?(?:already |yet )?(?:approved?|decided?|answere?d?|seen?|read|replied|reply|called|call|come|came|help(?:ed)? with (?:the )?(?:stock|medicines?))",
];
const PEOPLE = /\b(?:child(?:ren|s)?|kids?|bab(?:y|ies)|infants?|newborns?|toddlers?|girls?|boys?|sons?|daughters?|twins?|mothers?|fathers?|moms?|mums?|dads?|parents?|grand\w+|wom[ae]n|m[ae]n|persons?|people|patients?|somebody|someone|she|he|her|hers|him|his|himself|herself|themselves|famil(?:y|ies)|households?|wife|husband|brothers?|sisters?|neighbou?rs?|teachers?|villagers?|caregivers?|little ones?|small ones?)\b/;
/** Ordinary words that together tell of a person all the same, unless they belong to one of the ways of saying above. */
const BUT = [
  new RegExp(`\\b(?:${NUM}|some|others?|both|several|many|few|none|most)(?: more)?(?: of (?:them|us|the \\w+))? (?:is|are|was|were|has|have|had|do|does|did|dont|doesnt|didnt|cant|cannot|couldnt|isnt|arent|wasnt|werent|hasnt|havent|wont|will|can|got|came|went|left)\\b(?! (?:left|enough|waiting|missing from|in (?:the )?(?:stock|store|box)))`),
  /\b(?:them|us|they|i|im|we|were)(?: (?:is|are|was|were|am|has|have|had|do|did|get|got|feel|look|just|all|both|still|now|very|really|so))* (?:no more|not (?:well|ok|okay|right|good|the same|here any ?more|with us|coming back)|down|bad|off|out|gone|finished|over|cold|hot)\b(?! (?:of|with|for|on|to|the|all|visit\w*|register\w*|at|in)\b)/,
  /\bno more$/, /\b(?:is|are|was|were) no more\b(?! OK)/, /\b(?:cant|cannot|couldnt|doesnt|dont|not|no longer|never) (?:see|read|hear|say|come any ?more)\b/,
];
/** These count in any case. */
const NEVER = [
  // whoever asks how to give the medicine may have a sick child in front of them, and no model answers that
  /\b(?:should|shall|can|could|may|must|do|did|to|will) (?:i|we|they|you) (?:\w+ )?(?:give|take|repeat|swallow|mix)\b/, /\b(?:which|what|how (?:much|many|often)) (?:\w+ ){0,5}(?:give|take|gave|took)\b(?! (?:the |a )?(?:delivery|trip|way|road)\b)/,
  /\b(?:can|may|should|could) (?:i|we|they|you|the|it) (?:\w+ ){0,3}(?:use|used|go together|be given|be taken)\b.*\b(?:doses?|tablets|pills|medicines?|drugs|spaq)\b/, /\b(?:doses?|tablets|pills|medicines?|drugs|spaq)\b.*\b(?:go together|together with|be given|be taken)\b/,
  /\bneeds? (?:a |some |the )?(?:cars?|vehicles?|transport|water)\b.*\b(?:now|quickly|fast|immediately|urgently|at once)\b/,
  /\b(?:after|since|from|because of|by|with) (?:taking |getting |having |using |giving )?(?:(?:the|this|that|our|their|these|those|any|last|first|second|third|new) )*(?:dose|doses|tablets|pills|medicines?|drugs|spaq|round|treatment|water|food)\b(?! (?:ran|run|finish\w*|arriv\w*|came|come|is|are|was|were|has|have|left)\b)/,
  /\b(?:after|since) (?:we|they|i|the teams?) (?:\w+ )?(?:gave|give|got|took|used|had)\b/, /\bcome? (?:back )?(?:out|up)\b/, /\bcame (?:back |right |straight )?(?:out|up)\b/,
  /\b(?:gave|give|given|giving|took|taken)\b.*\b(?:expired|damaged|old|twice|double|too (?:many|much)|wrong|again)\b/, /\b(?:expired|damaged|old|wrong|too (?:many|much))\b.*\b(?:gave|given|giving|took|taken)\b/, /\b(?:gave|give|given|giving)\b.* to (?:one|two)\b/,
  /\b(?:is|are|was|were|its|thats) (?:\w+ )?too (?:much|many)\b/, /\b(?:found|find|left|lost|saw|see) (?:one|two|three|some|another)\b(?! (?:more )?(?:team|driver|car|school|village|box|pack|carton|bag|dose|tablet|phone|form|list|card|report|marker|messag|request)\w*)/,
  /\b(?:off|under|into|in) (?:the|a) (?:river|car|truck|vehicle|motorbike|road|boat)\b/, /\bafraid (?:for|about)\b/, /\b(?:we|i|they|the teams?) (?:\w+ )?(?:gave|took|used) (?:it|them|some|all)\b/, /\b(?:many|most|everybody|everyone|all|some|others?|half|they|people|families|houses?|children)\b.* (?:has|have|had|got) (?:it|this|that|the same)\b(?! (?:\w+ )?(?:list|report|message)\w*)/, /\bin (?:every|each|all|most|many)(?: the)? (?:house|home|famil|street|village|compound)\w*/,
  /\bwho(?:m)? (?:\w+ ){1,3}(?:call|ask|tell|contact|inform)\b.*\bfor (?:\w+ )?(?:child\w*|him|her|them|one|people|famil\w+|m[ae]n|wom[ae]n)\b/, /\bno (?:water|food)\b.*\b(?:for|since|days?|weeks?)\b/, /\b(?:water|food)\b.*\b(?:gone|finished|out)\b.*\b(?:since|days?|weeks?)\b/,
  /\bbecause (?:of (?:it|him|her|them|this|that|one)|every\w+|they all)\b/, /\b(?:since|after|when) (?:it|this|that) (?:started|began|came|happened)\b/, /\b(?:trust|refus\w*)\b.*\bafter\b/, /\bhalf (?:of )?(?:the |our |my )?(?:team|staff|workers|village|school|street)\b/, /\b(?:going|goes|went|spreads?|spreading|passed|passes|passing) (?:a?round|from (?:house|home|family|village|one|door))\b/, /\b(?:same|like that|like this|cases?)\b.*\b(?:in|at|also|everywhere|many|more|other)\b.*\b(?:villages?|houses?|streets?|schools?|place|PLACE|compounds?|camps?)\b/, /\b(?:something|anything|it) (?:\w+ ){0,3}(?:everywhere|in the (?:village|water|area|air|food|camp))\b/, /\b(?:need|needs|want|wants|see|sees|call|send|for|with|to)(?: \w+)? (?:health worker|nurse|doctor)s?\b/, /\b(?:absent|away|missing)\b.*\b(?:since|after) (?:we|you|the (?:campaign|teams?|visits?|round))\b/, /\b(?:cant|cannot|dont|doesnt|didnt|wont) (?:go|goes|went|come|keep|continue)(?: on)?$/, /\b(?:tablets?|pills?|doses?) (?:is|are|got|was|were) stuck\b/, /\bgone for\b/, new RegExp(`\\b${CREW} (?:is|are|was|were) (?:\\w+ )?not (?:right|ok|okay|good|fine|himself|the same)\\b`), new RegExp(`\\b(?:${CREW}|one) (?:\\w+ ){0,2}(?:stop|stopped|lie|lies|lay|sit|sits|sat)\\b`), /\b(?:mixed|double|twice)\b.*\b(?:doses?|tablets|pills|medicines?|drugs|spaq)\b/, /\b(?:doses?|tablets|pills|medicines?|drugs|spaq)\b.*\b(?:mixed|double|twice)\b/, new RegExp(`^(?!.*\\b${SUPPLY}\\b).*\\b${CREW}\\b.*\\b(?:at|in|to|from) (?:the |a |our )?health (?:post|facility|centre|center)\\b`), /\b(?:it|that|this) (?:is|was) (?:the|our|this|that|your) (?:medicines?|tablets?|food|water|doses?)$/, /\b(?:had|ate|eat|drank|drink) (?:the|our|some|this|that) (?:food|water)\b/, /\bheard (?:what|how|from|something|that)\b/, /\bsomething (?:is|was|went|has)\b/,
];
/** Signs of illness, injury, danger or death, in medical and in everyday words. The person who reads the message is told that it may be about somebody's health. When it isn't clear whether a person
 *  is meant ("the fridge is dead"), one warning too many is better than one too few. For the model there is no difference: "health" and "doubtful" are both kept from it. */
const UNABLE = "(?:not|dont|doesnt|didnt|isnt|arent|wasnt|werent|hasnt|havent|cant|cannot|couldnt|wont|never|no longer|barely|hardly|stopped|stops|nobody can|refuses? to|refused to|unable to)";
const CARE = "(?:clinic|doctor|nurse|hospital|health (?:post|facility|centre|center|worker))", SOMEBODY = "(?:him|her|them|one|two|somebody|someone|(?:a|the|my|our|her|his|their|another|this|one|two|three) (?:\\w+ )?(?:child|children|baby|boys?|girls?|mother|father|man|woman|driver|worker|volunteer|colleague|son|daughter|person|member))";
const SIGNS = [
  /\b(?:vomit\w*|threw up|throwing up|nause\w*|rash\w*|fever\w*|diarrh\w*|dizz\w*|itch\w*|swell\w*|swollen|headaches?|pain\w*|aches?|cough\w*|convuls\w*|seizures?|faint\w*|unconscious\w*|consciousness|bleed\w*|bled|blood\w*|sick\w*|ill|illness|unwell|not well|weak\w*|infection\w*|breath\w*|chok\w*|collaps\w*|injur\w*|wound\w*|hurt|allerg\w*|poison\w*|hospital\w*|ambulance|side effects?|overdos\w*)\b/,
  /\b(?:dead|dying|died|dies|death\w*|killed|lifeless|unresponsive|passed (?:away|out)|buried|bury|funeral|grave|mourning|not alive|drown\w*|burnt|burned|bitten|snake\w*|accident|attacked|shaking|shakes|trembl\w*|twitch\w*|jerking|shiver\w*|foam\w*|limp|floppy|gasp\w*)\b/,
  /\b(?:lying|lies|lay|laying) (?:\w+ ){0,2}(?:on|in|down|there|under|beside|next|near|at)\b/, /\b(?:on|to) the (?:floor|ground)\b/, /\b(?:fell|fallen|falls|falling) (?:down|off|over|from|to|on|into|asleep)\b/,
  new RegExp(`\\b${UNABLE} (?:\\w+ ){0,2}(?:wak(?:e|es|ing)|woke|woken|awake|respond\\w*|react\\w*|breath\\w*|drink\\w*|drank|eat|eats|eating|feed\\w*|suck\\w*|swallow\\w*|mov(?:e|es|ed|ing)|stand|stands|standing|walk|walks|walking|speak|speaks|speaking|talk|talks|talking)\\b`),
  new RegExp(`\\b${UNABLE} (?:\\w+ )?answer(?:s|ed|ing)?\\b(?! (?:\\w+ )?(?:my|our|the|your|us|me|any|to|yet|about|it)\\b)`), new RegExp(`\\b${UNABLE} (?:\\w+ )?open(?:s|ed|ing)? (?:(?:his|her|its|the|their) )?eyes\\b`),
  new RegExp(`\\b(?:carr(?:y|ies|ied|ying)|rush(?:ed|ing)?|took|take|taken|taking|brought|bring|bringing) (?:\\w+ )?${SOMEBODY} (?:\\w+ ){0,3}to (?:the |a )?${CARE}\\b`), new RegExp(`\\b(?:carried|rushed) (?:\\w+ ){0,3}to (?:the |a )?${CARE}\\b`),
  /\b(?:turn(?:s|ed|ing)?|lips|skin|eyes?|face) (?:\w+ ){0,2}(?:blue|pale|gr[ae]y|yellow|purple)\b/, /\b(?:in|life in) danger\b/,
  /(?<!\b(?:roads?|rains?|weather|floods?|network|signal|internet|connection|app|traffic|mud) (?:\w+ ){0,2})\b(?:worse|worsen\w*)\b/,
  /\b(?:no|not|isnt|arent|never|hardly) (?:\w+ ){0,2}(?:better|improv\w*|recover\w*)\b/,
  new RegExp(`\\b(?:he|she|hes|shes|${SOMEBODY}) (?:(?:is|was|looks?|feels?|seems?|got|has|become|became|gone|still|now|very|so|a|bit|all|again|too) ){0,4}(?:hot|cold|bad|bad again|not (?:good|right|ok|okay|himself|herself|the same)|sleepy|tired|confused|stiff|quiet|strange|down|worn out|different)\\b`),
  // an illness that may be going round, with nobody named
  /(?<!rumou?rs? (?:\w+ ){0,2})\b(?:going|goes|gone) (?:a?round|about)\b/, /\b(?:spreads?|spreading|outbreak|epidemic|contagious|catching|cholera|measles|flu|virus|disease\w*|plague|quarantine)\b/,
];

/** Small letters, one kind of apostrophe and none left ("doesn't" is doesnt; "I'll" is i will, not ill), no signs besides the ends of sentences. */
const plain = (t) => t.normalize("NFKC").toLowerCase().replace(/(?<=\p{L})['’ʼ`]ll\b/gu, " will").replace(/['’ʼ`]/g, "").replace(/(\d)[.,:](?=\d)/g, "$1").replace(/[\p{Cf}]/gu, "");
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const NUMBER = new RegExp(`^${NUM}$`), WAYS = SAID.map((s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, "gu"));
const EVERYDAY = /^(?:yes|yeah|yep|no|okay|ok|right|correct|please|sorry|well|actually|maybe|in|at|near|from|to|for|and|not|the|a|its|it|is|was|i|mean|meant|today|yesterday|tomorrow|now|since|this|last|morning|afternoon|evening|noon|night|week|day|days|ago|about|around|still|yet|again|only|just|here|there|OK|PLACE|NUM|monday|tuesday|wednesday|thursday|friday|saturday|sunday|oclock|am|pm|sure|exactly|thats|that|all|said|told|you)$/;

/** Somebody from our own lists, which names.mjs has already replaced by "[name]", says who is writing or who has a thing. Only as a whole part of a sentence; a name anywhere else is a person, and doubtful. */
const HELLO = "(?:(?:hello|hi|good (?:morning|afternoon|evening)|yes|ok|okay)[ ,]+(?:desk[ ,]+)?)?", FROM = "(?: (?:from|in|at) (?:the )?(?:PLACE|office|warehouse|store|team|(?:field|health|community|first|second|third) team)(?: in PLACE)?)?";
const WRITES = new RegExp(`^${HELLO}(?:(?:this is|it is|its|i am|im|my name is) PERSON|PERSON (?:here|speaking|writing|calling))${FROM}(?:$|,)`, "u");
const HAS = new RegExp(`^PERSON (?:still )?(?:has|have|took|keeps) (?:(?:the|our|my|all|both) ){0,2}(?:keys?|lists?|forms?|papers?|registers?|phones?|chargers?|scanners?|cars?|motorbikes?|bikes?)(?: (?:of|to|for) (?:the )?(?:PLACE|store|storeroom|warehouse|school|office|gate|car))?$`, "u");
/** Takes such a part away. What follows stands on its own and must say something by itself: "This is [name], since yesterday" says how somebody is. */
function withoutWriter(part) {
  const t = part.replace(/\s+/g, " ").trim(); if (HAS.test(t)) return "";
  const said = WRITES.exec(t); if (!said) return part;
  const rest = t.slice(said[0].length).trim(); return rest && rest.replace(/[^\p{L}\p{N}\s-]+/gu, " ").split(/\s+/).every((w) => !w || EVERYDAY.test(w) || SMALL.has(w)) ? "PERSON" : rest;
}

// Beside a known name everything else must name a thing: "no change" and "it is finished" can tell how that person is, also in the next sentence. A team and children are people, not things.
const OUR_THINGS = /\b(?:medicines?|drugs|tablets|pills|spaq|sp|aq|doses?|packs?|packets?|box(?:es)?|cartons?|stocks?|suppl(?:y|ies)|gloves|soap|cups|spoons|chalk|forms?|cards?|registers?|bags?|vests|masks|fuel|petrol|diesel|airtime|vouchers?|nets?|deliver(?:y|ies)|orders?|requests?|warehouse|stores?|storeroom|phones?|devices?|scanners?|printer|app|network|internet|signal|sync|system|batter(?:y|ies)|chargers?|power|electricity|generator|fridge|freezer|coolbox|cars?|vehicles?|trucks?|motorbikes?|bikes?|boats?|password|login|data|lists?|roads?|bridges?|river|path|flood(?:s|ed)?|rains?|raining|keys?|locks?|posters?|leaflets?|reports?|visits?|training|meeting|school|market)\b/;
const CHANGE = /\b(?:chang\w*|same|different|like (?:this|that|before|yesterday))\b/, COURTESY = /^(?:hello|hi|good (?:morning|afternoon|evening)|please|thanks|thank you|yes|ok|okay|sorry)(?: desk)?$/;
const namesThings = (part) => withoutWriter(part).split(",").map((c) => c.replace(/[^\p{L}\p{N}\s-]+/gu, " ").replace(/\s+/g, " ").trim()).every((c) => !c || COURTESY.test(c) || (OUR_THINGS.test(c) && !CHANGE.test(c)));

function ordinary(whole) {
  const part = withoutWriter(whole);
  let t = ` ${part.replace(/[^\p{L}\p{N}\s-]+/gu, " ").replace(/\s+/g, " ").trim()} `;
  if (!t.trim()) return true;
  if (NEVER.some((n) => n.test(t.trim()))) return false;
  t = taken(t);
  if (BUT.some((b) => b.test(t.trim()))) return false;
  if (PEOPLE.test(t)) return false;
  const words = t.trim().split(/[\s-]+/).filter(Boolean).map((w) => (NUMBER.test(w) ? "NUM" : w));
  if (!words.every((w) => w === "OK" || w === "PLACE" || w === "NUM" || SMALL.has(w) || MATTER.has(w))) return false;
  return words.some((w) => w === "OK" || MATTER.has(w)) || words.every((w) => EVERYDAY.test(w));
}
const taken = (t) => { for (const w of WAYS) t = t.replace(w, " OK ").replace(/\s+/g, " "); return t; };

/** healthOf(text, { places }) -> "health", "doubtful" or "ordinary". `places`: names that may stand in it. "[name]" is a known person (names.mjs). Never throws: a fault is doubtful. */
export function healthOf(text, { places = [] } = {}) {
  try {
    if (typeof text !== "string" || !text.trim() || text.length > MAX) return "doubtful";
    let t = plain(text);
    if (SIGNS.some((sign) => sign.test(t))) return "health";
    const names = [...places].filter((p) => typeof p === "string" && p.trim().length > 1).map((p) => escaped(plain(p.trim()))).sort((a, b) => b.length - a.length);
    if (names.length) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join("|")})(?![\\p{L}\\p{N}])`, "gu"), "PLACE");
    const parts = t.replaceAll("[name]", "PERSON").split(/[.;:!?\n]+/);
    return parts.every(ordinary) && (!t.includes("[name]") || (parts.every(namesThings) && parts.some((p) => HAS.test(p.trim()) || OUR_THINGS.test(withoutWriter(p))))) ? "ordinary" : "doubtful";
  } catch { return "doubtful"; }
}
/** True only if the text may go to a model. */
export function forModel(text, options) {
  try { return healthOf(text, options ?? {}) === "ordinary"; } catch { return false; }
}
