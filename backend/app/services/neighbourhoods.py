"""Approximate locality centres for suggestions and aggregate maps only."""
DHAKA_AREAS = {
    "Banani": (23.794, 90.404), "Gulshan": (23.792, 90.416),
    "Mohakhali": (23.779, 90.405), "Mirpur": (23.807, 90.368),
    "Dhanmondi": (23.747, 90.375), "Uttara": (23.876, 90.38),
    "Mohammadpur": (23.767, 90.36), "Badda": (23.78, 90.426),
    "Motijheel": (23.733, 90.418), "Old Dhaka": (23.71, 90.408),
    "Bashundhara": (23.816, 90.437), "Khilgaon": (23.75, 90.427),
}
CENTRES = {
    **DHAKA_AREAS, "Dhaka": (23.81, 90.41), "Chattogram": (22.36, 91.81),
    "Sylhet": (24.89, 91.87), "Khulna": (22.84, 89.54), "Rajshahi": (24.37, 88.6),
    "Rangpur": (25.74, 89.25), "Barishal": (22.7, 90.35), "Gazipur": (24, 90.42),
    "Narayanganj": (23.62, 90.5), "Cumilla": (23.46, 91.18), "Mymensingh": (24.75, 90.41),
}
ALIASES = {**{name.casefold(): name for name in CENTRES}, "bonani": "Banani",
           "puran dhaka": "Old Dhaka", "purandhaka": "Old Dhaka", "chittagong": "Chattogram",
           "mohakhali dohs": "Mohakhali", "বনানী": "Banani", "গুলশান": "Gulshan",
           "মহাখালী": "Mohakhali", "পুরান ঢাকা": "Old Dhaka"}


def canonical(area):
    if not area:
        return area
    key = area.strip().casefold().removesuffix(", dhaka").strip()
    return ALIASES.get(key, area.strip())
