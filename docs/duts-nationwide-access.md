# DUTS nationwide access

These rules stay. Do not put shopping or customer requests behind a Harare/Gweru list, or behind a CLIENT-only role.

## Who can buy and request

Every registered account that is not suspended and not deleted can shop, place orders, request a delivery, post a customer task, and use Bigie as a customer. Couriers, Bigies, merchants, and admins keep their own powers. Roles add powers. They do not take customer access away, and nobody has to switch into a client mode.

Do not grant merchant, courier, or admin powers because someone can shop. Do not mass-update `User.roles` to add CLIENT.

A person cannot accept their own delivery or their own Bigie task. Payment, pricing, and earnings checks stay as they are.

## Where DUTS works

Service is nationwide in Zimbabwe: cities, towns, suburbs, villages, rural communities, and growth points. Harare and Gweru are not an allowlist. Adding a town does not need a deploy.

Fraud checks, a suspension, and a closed shop still apply.

## Bigies

A place can be fulfilled when at least one approved, eligible Bigie is inside the configured service radius of the pickup and the destination. One Bigie is enough. There is no headcount that has to "turn a town on."

Walking, bicycle, and public transport stay eligible. This rule does not turn motorized activation or real document uploads on.

Check coverage again before fulfillment is confirmed. Do not assign the same job twice, and do not give a Bigie a second active job. A Bigie who is only registered nearby is not a promise that the delivery will happen.

When nobody is free, say exactly:

No Bigie is available near you right now. Please try again later.

Do not say DUTS is permanently unavailable in that place.

## Addresses

A customer can save a manual address, including a landmark, a village, or another spelling, without a successful geocode. GPS pins and map pins are allowed when the customer supplies them. Never invent coordinates.

Saving an address is not the same as being able to deliver there. If the precise point is missing, the customer confirms a location before distance fees and Bigie assignment.
