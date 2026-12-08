from collections import defaultdict

from inventory.models import StockLot

from .models import SellablePack


def checkout_packs(pack_ids, lock=False):
    packs = SellablePack.objects.filter(id__in=pack_ids, published=True).select_related("product").order_by("pk")
    if lock:
        packs = packs.select_for_update(of=("self",))
    return {pack.pk: pack for pack in packs}


def product_lots(product_ids, lock=False):
    lots = StockLot.objects.filter(
        company_mapping__product_id__in=product_ids,
        restricted_at__isnull=True,
    ).select_related("company_mapping").order_by("pk")
    if lock:
        lots = lots.select_for_update(of=("self",))
    by_product = defaultdict(list)
    for lot in lots:
        by_product[lot.company_mapping.product_id].append(lot)
    return by_product


def complete_packs(pack, lot):
    # The receiving ledger already keeps quarantined stock out of on-hand.
    return int(lot.available // pack.inventory_quantity)


def pack_projection(pack, lots):
    return {
        "id": pack.pk,
        "product_name": pack.product.name,
        "name": pack.name,
        "description": pack.product.description,
        "unit": pack.product.unit,
        "inventory_quantity": format(pack.inventory_quantity, ".3f"),
        "price_paise": pack.price_paise,
        "price_version": str(pack.price_version),
        "available_packs": max((complete_packs(pack, lot) for lot in lots), default=0),
        **shopfront(pack),
    }


def shopfront(pack):
    """Presentation details for resident product cards. None of them affect the price."""
    product = pack.product
    return {
        "product_id": product.pk,
        "category": product.category,
        "organic": product.organic,
        "grade": product.grade,
        "origin": product.origin,
        "distance_km": product.distance_km,
        "storage_tip": product.storage_tip,
        "image_url": product.image_url,
        "mrp_paise": pack.mrp_paise,
    }


def pack_projections(packs):
    packs = list(packs)
    lots = product_lots({pack.product_id for pack in packs})
    return [pack_projection(pack, lots[pack.product_id]) for pack in packs]
