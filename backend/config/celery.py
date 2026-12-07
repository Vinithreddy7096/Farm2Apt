import os

from celery import Celery


os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
app = Celery("farm2apt", broker=os.getenv("CELERY_BROKER_URL", "redis://127.0.0.1:6379/0"))
app.conf.update(
    timezone="UTC",
    task_ignore_result=True,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    beat_schedule={
        "campaign-cutoffs": {"task": "farm2apt.campaign_cutoffs", "schedule": 10.0},
        "payment-reconciliation": {"task": "farm2apt.payment_reconciliation", "schedule": 10.0},
        "notification-outbox": {"task": "farm2apt.notification_outbox", "schedule": 10.0},
    },
)


@app.task(name="farm2apt.campaign_cutoffs")
def campaign_cutoffs():
    from campaigns.services import sweep_campaigns

    return sweep_campaigns()


@app.task(name="farm2apt.payment_reconciliation")
def payment_reconciliation():
    from payments.services import sweep_payments

    return sweep_payments()


@app.task(name="farm2apt.notification_outbox")
def notification_outbox():
    from notifications.services import sweep_notifications

    return sweep_notifications()
