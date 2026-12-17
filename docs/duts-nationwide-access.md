# DUTS nationwide access

These rules stay. Do not put shopping or customer requests behind a Harare/Gweru list, or behind a CLIENT-only role.

## Who can buy and request

Every registered account that is not suspended and not deleted can shop, place orders, request a delivery, post a customer task, and use Bigie as a customer. Couriers, Bigies, merchants, and admins keep their own powers. Roles add powers. They do not take customer access away, and nobody has to switch into a client mode.

Do not grant merchant, courier, or admin powers because someone can shop. Do not mass-update `User.roles` to add CLIENT.

A person cannot accept their own delivery or their own Bigie task (`OWN_JOB`, `SELF_OFFER`). Payment, pricing, and earnings checks stay as they are.

## Where DUTS works

Service is nationwide in Zimbabwe: cities, towns, suburbs, villages, rural communities, and growth points. Harare and Gweru are not an allowlist. Adding a town does not need a deploy.

The public shop line is: Shop anywhere in Zimbabwe. Get it delivered by a Bigie near you.

Fraud checks, a suspension, and a closed shop still apply.

## Discovery and delivery

Customers may browse shops whether or not a Bigie can deliver right now. Shop discovery stays on its own radius (shopping areas match within 40 km). Do not shrink discovery to the Bigie service radius.

Before a new Bigie delivery is confirmed, one eligible person must be able to carry the parcel the whole way:

- a current or sufficiently recent location
- the pickup, within that person's discovery radius
- their transport method
- they are approved, free, and not already on an active job

Walking still has to keep every stop and the path inside the 3 km walking cap. Bicycle, public transport, and other suitable methods only have to be within the service radius of the pickup. The destination is not limited by that radius, and there is no extra nationwide distance cap. A person near only the destination cannot start the pickup. One person is enough. There is no headcount and no city allowlist.

Shop checkout is separate. A local courier still has to cover both the shop and the customer inside the service radius. That check does not turn a shop courier into a nationwide carrier.

If the customer is collecting from the merchant, do not require a Bigie. Saving a merchant pickup or an existing order does not rewrite history.

## Distance

`BIGIE_SERVICE_RADIUS_KM` defaults to 15 km. For a Bigie delivery, that is how far bicycle, public transport, and motorized methods must be from the pickup. It is not a cap on the rest of the journey, and it is not the walking distance.

Walking stays at 3 km (`BIGIE_WALKING_MAX_KM`). A walker is not treated as able to cover 15 km. These are env settings, not per-city constants. The Harare and Gweru package fee table is unchanged. Shop areas still match within 40 km.

A live location older than `BIGIE_LOCATION_MAX_AGE_MINUTES` (default 90) does not count. A pin with no clock still counts as current.

The app asks for a fresh location when a Bigie goes online, opens available deliveries, or accepts one. It does not track in the background. 90 minutes stays the default. That ceiling covers checkout when the person is not in the app. The working pin is refreshed at those three moments.

## Harare and Gweru

Harare and Gweru no longer skip Bigie coverage for new delivery orders. The old geographic bypass let those cities confirm a delivery with nobody nearby. That bypass is gone. The package fee table for those cities stays. Pickup stays. Orders already stored are not rewritten.

A new delivery in Harare, Gweru, or anywhere else confirms only when one eligible Bigie or delivery courier can cover the shop and the customer, or the customer is collecting it themselves.

## Bigies

Walking, bicycle, and public transport stay eligible. This rule does not turn motorized activation or real document uploads on.

Check coverage again when a delivery is confirmed, and again when someone is assigned or accepts. A new delivery offer is listed and pushed only to a person who can cover that journey. Acceptance checks again. An assigned or active delivery stays with the person who has it. Do not assign the same job twice, and do not give a Bigie a second active job. A person cannot accept their own delivery or their own Bigie task. A Bigie who is only registered nearby is not a promise that the delivery will happen.

When nobody is free, say exactly:

No Bigie is available near you right now. Please try again later.

Do not say DUTS is permanently unavailable in that place. Do not say the city is unsupported.

## Addresses

A customer can save a manual address, including a landmark, a village, or another spelling, without a successful geocode. GPS pins and map pins are allowed when the customer supplies them. Never invent coordinates.

Saving an address is not the same as being able to deliver there. If the precise point is missing, the customer confirms a location before distance fees and Bigie assignment.
