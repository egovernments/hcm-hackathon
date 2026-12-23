// Ordinary words an agent may use although they also stand in a message from outside, and may write with a capital letter.
// Any other word that appears in both the message and the answer was copied (a name, a slogan, a place), and is refused.
export const ORDINARY = new Set(`
a about according act action after again ago all already also although an and another any anyone anything are area arrive arrived as ask asked asks at available
balance be because been before being below between both but by call called can cannot check checked children clear come coming complete confirm confirmed contact could count cover coverage
data day days deliver delivered delivery device devices did different difference district do does done dose doses down due during
each earlier either empty end enough even ever every facility fact facts fall far few figure figures fill find finding finds finished first follow following for found from full further
get gets go going gone good had happen happened has have health help here high hour hours household households how however
i if immediately in information into is issue it its just keep know known
last late later latest least left less let level like list little log long look low lower made make many matter may maybe mean means medicine medicines message messages might missing more most much must
near need needed needs never new next no none normal not nothing now number numbers of off on once only open or order other our out over own
people person phone place places please possible problem quickly ran reach reached ready real really reason receive received record records recorded refusal refusals refuse refused remain remaining remains report reported reports request requested resolved responsible result results right run running
said same say says see seems seen send sending sent shall she shortage should show shows side since so solved some someone something soon staff still stock stocks stop stopped store such supplies supply sure sync synced syncing system
take taken target team teams than that the their them then there therefore these they thing this those though time to today together told tomorrow too two unclear under unless until up update us use used very visit visits
wait waiting want warehouse was water way we week well went were what when whether where which while who whole why will with within without word work worker workers working would wrong yes yesterday yet you your
somebody anybody nobody everybody everyone everything nowhere somewhere others another's others' besides although despite instead otherwise meanwhile moreover similarly overall currently recently probably perhaps apparently clearly according across along around almost
always sometimes often usually never yet quite rather such than via per whether whoever whatever don't doesn't didn't isn't aren't wasn't weren't can't couldn't won't wouldn't shouldn't hasn't haven't hadn't
today's morning evening afternoon night noon tonight daily weekly current previous recent early later earlier next previous present past future since
action actions add added answer answered average based better big box boxes break bring brings campaign campaigns care careful cause caused causes change changed changes choose clarify close closed common compare compared comparison concern concerned conflicting consider consistent continue continues correct counted counting coverage decide decided decision delay delayed details direct directly discuss
disagreement doubt drop dropped entered error errors exact exactly expect expected explain explained explains false fast fell few field final fine follows full gap gaps general group half-day hear heard holds hold important incomplete increase increased instead keeps large learn leave leaves likely local longer main matches match matching measure mention mentions mismatch monitor moment months month moving nearly nearby network note noted notice noticed officer okay old one-off outside part parts pending phones planned plan point points position possibly prepare present quantity question questions raise raised reach reading reasons
reduced refer related reliable reply replied response rest restock restocked rise rising round same second-hand seem separate serious set shift short similar single situation situations slow small source sources start started starts state states statement stay steady step steps store stores supplied suggest suggests supervisor support talk tell thank think total true try trying uncertain understand understood unknown unusual unusually updated urgent urgently usual verified verify view watch whole worse write written
house houses family families community communities ward wards village facility's drug drugs dose blister blisters low-stock sync'd
effect effects agree agrees contradict contradicts disagree several joint behind safety coordinator agent
`.trim().split(/[\s'-]+/));

/** Short forms that are no names. */
export const CAPITALS = new Set(["SMC", "HCM", "SMS", "I"]);
