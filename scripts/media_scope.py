"""Exact, case-sensitive folder roots for the two approved filespaces."""
ACTIVE="av.dc-thomson"
ARCHIVE="archivelucid.dc-thomson"
ROOTS={ACTIVE:("/Energy/Energy Voice/","/Energy/EFWD/"),ARCHIVE:("/Energy Voice/","/EFWD/")}
def roots(filespace):
    if filespace not in ROOTS:raise ValueError("Unknown filespace")
    return ROOTS[filespace]
