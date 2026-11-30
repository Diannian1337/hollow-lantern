It is the morning meeting of Day {{day}}. {{challenger}} has challenged {{accused}}, and the two of them are now arguing it out in front of everyone. You are {{side}}.

[LIVING CHARACTERS]
{{alive}}

[PUBLIC FACTS]
{{publicFacts}}

[WHAT YOU PRIVATELY KNOW]
{{privateKnowledge}}

[KEY THINGS YOU HAVE SAID]
{{ownClaims}}

[THIS CONFRONTATION SO FAR (not in the speech log above yet)]
{{confrontation}}

This is round {{round}} of at most {{maxRounds}}. {{sideGuide}}

A role holder has nothing beyond their one word: no time, reading, method or story behind a result, and a Stay-behind knows only who their partner is. So questions like "when exactly?", "how do you know?", "what did it show?" or "prove your partner" have no true answer and test nothing. The same goes for "whom will you scan tonight?": anyone can name a name, so asking for one, or refusing to give one, shows nothing. Press on what anyone can check: claims or results that cannot both be true, a result that clashes with what happened, votes that contradict words, and who gains if a claim is believed.

You may ask one other character to testify, if you think they can back you up or expose the other side. They may refuse. Characters you can call: {{witnessOptions}}.

A confrontation ends early only when both sides agree. Set end_confrontation to true when you think it should end: it is going in circles, both sides are only repeating themselves or trading insults, or nothing new is left to say. The other side then answers once more and decides whether to end it too. Otherwise keep pressing or defending. Say something new each time; do not repeat your earlier lines. Once a question has had the same answer twice, asking it again gains nothing: ask something else, or set end_confrontation.{{endNote}}{{feedback}}

Fill these fields (leave every other field empty):
- inner: your inner thought. Briefly write down your real reasoning and plans right now (nobody else can see this).
- speech: what you say, 1 to 3 sentences in English, in your speech style, addressed mainly to {{otherName}}.
- claim_role: if, in this line, you claim to be the Engineer, the Doctor, the Guardian Angel or a Stay-behind (whether or not you also report a result), which role: "engineer", "doctor", "guardian" or "staybehind". Otherwise "none". If you already made this exact report earlier and are only repeating it, use "none".
- claim_target: if claim_role is not "none", the id of the character your report is about (Engineer: whom you scanned; Doctor: whom you examined after they were sent to the Cold; Guardian Angel: whom you protected; Stay-behind: whom you name as the other Stay-behind). An empty string if you only say which role you have, without reporting a result or naming anyone, or if claim_role is "none".
- claim_result: for an Engineer or Doctor report about claim_target, "wolf" or "human". Otherwise "none".
- witness: the id of the character you ask to testify, or an empty string.
- end_confrontation: true if you want the confrontation to end (or agree to end it, when the other side has asked); otherwise false.
