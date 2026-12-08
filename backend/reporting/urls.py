from django.urls import path

from .views import pilot_report


urlpatterns = [path("staff/pilot-report/", pilot_report)]
