import re

# Multiple matches matter, e.g. a Tuscan entree can also advertise garlic butter.
FLAVORS = {
    "honey_garlic": "honey (?:soy )?garlic|garlic honey|sweet garlic",
    "garlic_butter": "garlic butter|butter garlic",
    "creamy_tuscan": "creamy (?:garlic )?tuscan|tuscan cream|marry me",
    "lemon_herb": "lemon herbs?|herb lemon|lemon (?:dill|rosemary|thyme)",
    "lemon_garlic": "lemon garlic|garlic lemon",
    "teriyaki": "teriyaki",
    "sweet_chili": "sweet chill?i",
    "sesame_ginger": "sesame ginger|ginger sesame",
    "maple_dijon": "maple dijon|dijon maple",
    "balsamic": "balsamic",
    "cajun": "cajun",
    "pesto": "pesto",
    "alfredo": "alfredo",
    "garlic_parmesan": "garlic parm(?:esan)?|parmesan garlic",
    "cilantro_lime": "cilantro lime|lime cilantro",
    "chipotle": "chipotle",
    "chimichurri": "chimichurri",
    "bbq": "bbq|barbe[qc]ued?",
    "buffalo": "buffalo",
    "tikka_masala": "tikka masala",
    "butter_curry": "butter (?:chicken|paneer|curry)|makhani",
    "green_curry": "green curry",
    "red_curry": "red curry",
    "fajita": "fajitas?",
    "piccata": "piccata",
    "marsala": "marsala",
    "scampi": "scampi",
    "parmigiana": "parmigiana|(?:chicken|eggplant|veal) parmesan",
    "orange_glaze": "orange (?:glazed?|chicken|beef|sauce)|orange soy",
    "kung_pao": "kung pao",
    "general_tso": "general tso",
    "bulgogi": "bulgogi",
    "shawarma": "shawarma",
    "souvlaki": "souvlaki",
    "taco_seasoned": "taco (?:season\\w*|spic\\w*)",
    "peanut_sauce": "peanut sauce|satay",
    "honey_mustard": "honey (?:mustard|dijon)",
    "honey_soy": "honey soy|soy honey",
    "ginger_soy": "ginger (?:and )?soy|soy (?:sauce )?(?:and )?ginger",
    "rosemary_garlic": ("rosemary (?:thyme )?(?:and )?garlic|garlic (?:thyme )?(?:and )?rosemary"),
    "carnitas": "carnitas",
    "coconut_curry": "coconut (?:\\w+ ){0,2}curry",
    "stroganoff": "stroganoff",
    "bolognese": "bolognese",
    "aglio_olio": "aglio (?:e )?olio",
    "lo_mein": "lo mein",
    "enchilada": "enchiladas?",
    "chili": r"(?<!sweet )chill?i(?! (?:sauce|flakes|powder|paste|oil|bean))",
}


def flavor_profile_signature(title: str, description: str = "") -> frozenset[str]:
    text = re.sub(r"[^a-z]+", " ", f"{title} {description}".lower())
    matches = {
        label for label, pattern in FLAVORS.items() if re.search(rf"\b(?:{pattern})\b", text)
    }
    if "spinach" in text and "tomato" in text and "cream" in text:
        matches.add("tomato_spinach_cream")
        if "sun dried tomato" in text:
            matches.add("creamy_tuscan")
    return frozenset(matches)
