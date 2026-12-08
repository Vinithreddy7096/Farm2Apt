from django.shortcuts import get_object_or_404
from django.views.decorators.cache import never_cache
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from payments.views import IsFinance

from .models import PilotCycle
from .services import describe, report


class CycleQuery(serializers.Serializer):
    cycle_id = serializers.IntegerField(required=False, min_value=1)
    apartment_id = serializers.IntegerField(required=False, min_value=1)
    kind = serializers.ChoiceField(choices=PilotCycle.Kind.values, required=False)


@never_cache
@api_view(["GET"])
@permission_classes([IsFinance])
def pilot_report(request):
    query = CycleQuery(data=request.query_params)
    query.is_valid(raise_exception=True)
    cycles = PilotCycle.objects.select_related("campaign__window", "campaign__apartment")
    apartment_id = query.validated_data.get("apartment_id")
    if apartment_id is not None:
        cycles = cycles.filter(campaign__apartment_id=apartment_id)
    kind = query.validated_data.get("kind")
    if kind is not None:
        cycles = cycles.filter(kind=kind)
    cycle_id = query.validated_data.get("cycle_id")
    if cycle_id is None:
        return Response({"cycles": [describe(cycle) for cycle in cycles]})
    return Response(report(get_object_or_404(cycles, pk=cycle_id)))
