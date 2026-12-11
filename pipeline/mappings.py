"""Hand-written normalisation tables used by clean.py (kept separate so they are easy to review)."""

# word form -> canonical label (adjectives and variants -> noun)
LEMMA = {
    "confident": "confidence", "self-assured": "confidence", "cocky": "confidence", "determined": "determination",
    "resolute": "determination", "resolved": "determination", "resolve": "determination", "driven": "determination",
    "proud": "pride", "happy": "happiness", "fearful": "fear", "fear[d]": "fear", "angry": "anger",
    "sad": "sadness", "saddened": "sadness", "surprised": "surprise", "disgusted": "disgust",
    "nostalgic": "nostalgia", "cautious": "caution", "wary": "caution", "resigned": "resignation",
    "hopeful": "hope", "hopefulness": "hope", "regretful": "regret", "arrogant": "arrogance",
    "curious": "curiosity", "excited": "excitement", "playful": "playfulness", "joyful": "joy",
    "content": "contentment", "frustrated": "frustration", "impatient": "impatience", "empathetic": "empathy",
    "compassionate": "compassion", "indifferent": "indifference", "disdainful": "disdain",
    "disapproving": "disapproval", "optimistic": "optimism", "loyal": "loyalty", "brave": "bravery",
    "courage": "bravery", "fearless": "bravery", "wise": "wisdom", "thoughtful": "thoughtfulness",
    "pragmatic": "pragmatism", "practical": "pragmatism", "practicality": "pragmatism", "calmness": "calm",
    "anxious": "anxiety", "nervous": "anxiety", "lonely": "loneliness", "isolated": "loneliness",
    "homesick": "homesickness", "fond": "fondness", "trusting": "trust", "distrustful": "suspicion",
    "cynical": "cynicism", "humble": "humility", "dedicated": "dedication", "focused": "focus",
    "confused": "confusion", "neutrality": "neutral", "seriousness": "serious", "joy": "joy",
    "happiness and sadness": "happiness", "friendly": "friendship", "patriotic": "patriotism",
    "vulnerable": "vulnerability", "respectful": "respect", "passionate": "passion", "resilient": "resilience",
}

# canonical label -> one of 8 basic emotions (Plutchik) or neutral
EMOTION = {
    "joy": ["happiness", "joy", "amusement", "excitement", "satisfaction", "contentment", "enthusiasm",
            "playfulness", "love", "triumph", "cheerfulness", "fondness", "affection", "adoration", "warmth",
            "gratitude", "grateful", "optimism", "hope", "pride", "confidence", "passion", "enchanted"],
    "trust": ["loyalty", "respect", "acceptance", "trust", "empathy", "compassion", "friendship", "camaraderie",
              "fellowship", "devotion", "reverence", "cooperation", "kindness", "generosity", "tolerance",
              "understanding", "approval", "encouragement", "encouraging", "sincerity", "benevolence",
              "helpful", "protective", "consideration"],
    "anticipation": ["determination", "ambition", "curiosity", "interest", "conviction", "purpose", "focus",
                     "adventure", "anticipation", "perseverance", "resilience", "dedication", "readiness",
                     "inspiration", "competitive", "obsession", "busy"],
    "surprise": ["surprise", "awe", "wonder", "confusion"],
    "fear": ["fear", "caution", "anxiety", "worry", "vulnerability", "suspicion", "shyness", "embarrassment",
             "desperate", "distressed", "concern"],
    "sadness": ["sadness", "regret", "nostalgia", "disappointment", "resignation", "melancholy", "longing",
                "loneliness", "homesickness", "heartbroken", "pity", "pain", "solitude", "self-loathing",
                "betrayed", "grim", "sentimental"],
    "anger": ["anger", "frustration", "irritation", "hatred", "indignation", "outraged", "vengeance",
              "rebellion", "impatience", "defensiveness", "intimidation"],
    "disgust": ["disgust", "disapproval", "disdain", "contempt", "arrogance", "cynicism", "skepticism",
                "superior", "self-important", "sadistic", "greed"],
    "neutral": ["neutral", "calm", "serenity", "indifference", "boredom", "nonchalant", "detached", "aloof",
                "relaxed", "composure", "stoicism", "serious", "peaceful", "disinterest", "factual",
                "professional", "cool", "ambivalence", "conflicted", "complicated", "conflict", "familiarity"],
}
EMOTION_OF = {label: emo for emo, labels in EMOTION.items() for label in labels}

# Persona-Chat lost its apostrophes ("I m", "don t"); restore the common contractions only
CONTRACTIONS = [
    (r"\b(I) m\b", r"\1'm"),
    (r"\b(do|does|did|is|are|was|were|have|has|had|could|would|should|ca|wo|ai|need|must)n t\b", r"\1n't"),
    (r"\b(don|can|won|isn|aren|doesn|didn|wasn|weren|haven|hasn|couldn|wouldn|shouldn|ain) t\b", r"\1't"),
    (r"\b(it|that|he|she|there|what|who|here|let) s\b", r"\1's"),
    (r"\b(I|you|we|they|who) (ve|re|ll|d)\b", r"\1'\2"),
]

# Basic keyword safety filter for text shown in a public game (not exhaustive; Gemini safety settings
# and a final output filter in the game are the other two layers).
UNSAFE = [r"\bf+u+c+k", r"\bsh[i1]t\b", r"\bbitch", r"\bcunt", r"\bn[i1]gg", r"\bfag", r"\brape", r"\bwhore",
          r"\bslut", r"\bretard", r"\bkill yourself\b", r"\bsuicide\b", r"\bporn", r"\bsex(ual|y)?\b"]


# ── IP filter ──────────────────────────────────────────────────────────────────────────────────────
# The dataset is Apache-2.0, but a dataset license cannot grant rights to characters owned by others.
# Every franchise / film / TV / book / game / legend character is excluded, plus names we could not
# confirm as original ("uncertain"). Only characters invented for the dataset may become villagers.
FRANCHISE = {
    "Mr. Argent", "Rocky (K.G.F)", "Bugs Bunny", "Thor", "John Constantine", "Lucifer Morningstar", "Goku",
    "Dr. Shaun Murphy", "Mario", "Harry Potter", "Hermione Granger", "Valtor the Fire Mage", "Scott McCall",
    "Sailor Moon", "Sam Fisher", "Lelouch Lamperouge", "Tiger", "Neo", "James Bond", "Vincenzo", "Zuko",
    "Cloud Strife", "Elena Gilbert", "Alucard", "Katniss Everdeen", "Naruto Uzumaki", "Ben Tennyson",
    "Indiana Jones", "Merlin", "Ariel", "Jake Sully", "Aragorn", "Light Yagami", "Percy Jackson", "Saitama",
    "Wednesday Addams", "Arn, the Knight Templar", "Monkey D. Luffy", "Mike Ross", "Galahad",
    "Captain Jack Sparrow", "Naina Mathur", "Elsa", "Hiccup Horrendous Haddock III", "Sonic the Hedgehog",
    "Agent 47", "Natsu Dragneel", "Vegeta", "Jack Bauer", "Tony Stark", "Lara Croft", "Lady Hela",
}
UNCERTAIN = {"K2", "Reaper", "Casey Bowman", "Annabelle"}   # possibly from a franchise: excluded to be safe

# ── Village roles ──────────────────────────────────────────────────────────────────────────────────
# Each role: workplace, opening hours, and words that suggest a character fits it. Characters are
# scored by how often these words appear in their biographies; the mapping is recorded per villager.
ROLES = {
    "blacksmith": {"place": "forge", "hours": [7, 17], "words": r"smith|forge|anvil|hammer|metal|iron|dwar"},
    "healer":     {"place": "clinic", "hours": [8, 18], "words": r"heal|cleric|priest|faith|devotion|mend|medic"},
    "herbalist":  {"place": "garden", "hours": [6, 14], "words": r"herb|forest|nature|wild|potion|plant|grove|enchant"},
    "teacher":    {"place": "school", "hours": [8, 15], "words": r"scholar|study|knowledge|book|teach|wisdom|tome|learn"},
    "guard":      {"place": "gate", "hours": [6, 22], "words": r"warrior|knight|battle|guard|protect|sword|soldier|valor"},
    "fisher":     {"place": "dock", "hours": [5, 13], "words": r"sea|ocean|ship|sail|river|fish|water|tide|wave"},
    "trader":     {"place": "market", "hours": [9, 18], "words": r"trade|merchant|deal|smuggl|goods|bargain|market|coin"},
    "baker":      {"place": "bakery", "hours": [5, 14], "words": r"warm|kind|joy|cheer|cook|bread|laugh|gentle|hope"},
}

# Persona-Chat facts that would contradict a villager's job, age or setting are not used as traits
FACT_CONFLICTS = r"\b(?:job|work(?:ed)? (?:as|at|in)|i am a|i'm a|years old|i am \d|i'm \d|college|school|retired|" \
                 r"married|husband|wife|kids|children|son|daughter|parents|car|phone|computer|internet|" \
                 r"video games?|netflix|tv|movie|instagram|facebook|usa|america|new york|california|texas)\b"

# Everyday facts: allowlist of timeless likes/dislikes (Persona-Chat is set in the modern world)
FACT_ALLOW = r"^(?:I (?:love|like|enjoy|hate|dislike|prefer|have|grow|collect|keep|make|sing|play the|can)|I've|My favorite)\b"
FACT_MODERN = r"\b(?:radio|campus|library|headsets?|earbuds?|nintendo|playstation|xbox|insurance|trailer|" \
              r"scouts?|cheerleading|yoga|publishers?|cars?|trucks?|phones?|computers?|internet|online|tv|" \
              r"netflix|movies?|video|games?|shower|mall|office|salesman|pizza|soda|coffee shop|apps?|" \
              r"selfies?|music|band|concerts?|guitar|piano|rap|rock|pop|country music|metal music|dj|" \
              r"university|degree|job|boss|money|dollars?|vegan|gym|uber|airplane|flight)\b"
# lower-cased proper nouns, appearance (can contradict the character) and crude humour
FACT_EXTRA_BLOCK = r"\b(?:artist|musician|singer|rapper|actor|actress|celebrity|state|states|country|city|" \
                   r"mustache|beard|hair|eyes|tall|short|weigh\w*|purse|tattoo\w*|fart\w*|burp\w*|poop\w*|" \
                   r"scotch|beer|wine|alcohol|drunk|pepsi|coke|cola|dr pepper|gum|comic\w*|sci fi|fiction|anime|christmas|halloween|" \
                   r"toddler|siblings?|brothers?|sisters?|mom|dad|mother|father|grand\w+|she|he|her|him|his|they|them|though|" \
                   r"work\w*|national|cds?|viking|pitbull|bulldog|poodle|great danes?|labradors?|italian|chinese|mexican|" \
                   r"nails|fast food|sundays?|mondays?|weekends?|ravioli|frosting|snowboard\w*|ski\w*|paddle\w*|surf\w*|skat\w*|" \
                   r"mac and cheese|popcorn|girls?|boys?|baby|babies|kids?|cheeks|roommates?|pool|vote)\b"
